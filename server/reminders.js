const cron = require('node-cron');
const db = require('./db');
const { daysBetween, todayInTimezone } = require('./dates');

const offsetConfig = process.env.REMINDER_DAYS || '30,15,7,1,0';
const offsets = offsetConfig.split(',').map((value) => value.trim()).map(Number);
if (!/^\d+(,\d+)*$/.test(offsetConfig.trim()) || offsets.some((days) => !Number.isInteger(days) || days > 365)) {
  throw new Error('REMINDER_DAYS must be a comma-separated list of whole days between 0 and 365.');
}

function generateReminders(onReminder = () => {}) {
  const today = todayInTimezone();
  const docs = db.prepare(`SELECT d.*, v.registration, v.make_model, c.name AS client_name, c.phone
    FROM documents d JOIN vehicles v ON v.id=d.vehicle_id JOIN clients c ON c.id=v.client_id`).all();
  const insert = db.prepare('INSERT OR IGNORE INTO reminders(document_id,due_date,days_before) VALUES(?,?,?)');
  const addActivity = db.prepare('INSERT INTO activity(kind,message) VALUES(?,?)');
  const notifications = [];
  let created = 0;

  const tx = db.transaction(() => {
    for (const document of docs) {
      const days = daysBetween(document.expiry_date, today);
      for (const offset of offsets) {
        if ((days >= 0 && days <= offset) || (days < 0 && offset === 0 && days >= -7)) {
          const result = insert.run(document.id, document.expiry_date, offset);
          if (!result.changes) continue;

          created++;
          const title = days < 0 ? `${document.doc_type} expired` : `${document.doc_type} due in ${days} day(s)`;
          const body = `${document.registration} · ${document.client_name} · ${document.phone} · expires ${document.expiry_date}`;
          notifications.push({ title, body, documentId: document.id });
          addActivity.run('reminder', `${title} — ${body}`);
        }
      }
    }
  });

  tx();
  for (const notification of notifications) {
    try {
      onReminder(notification);
    } catch (error) {
      console.error('Unable to deliver a desktop reminder notification:', error);
    }
  }
  return { created };
}

function startReminderJob(onReminder) {
  generateReminders(onReminder);
  return cron.schedule('15 8 * * *', () => generateReminders(onReminder), {
    timezone: process.env.APP_TIMEZONE || 'Asia/Kolkata'
  });
}

module.exports = { generateReminders, startReminderJob };
