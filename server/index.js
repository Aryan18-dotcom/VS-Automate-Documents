require('dotenv').config();

const express = require('express');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { randomUUID } = require('crypto');
const multer = require('multer');
const ExcelJS = require('exceljs');
const { parse } = require('csv-parse/sync');
const helmet = require('helmet');
const morgan = require('morgan');
const db = require('./db');
const { generateReminders, startReminderJob } = require('./reminders');
const { todayInTimezone } = require('./dates');
const {
  isValidEmail,
  isValidIsoDate,
  normalizeDocumentType,
  normalizePhone,
  normalizeRegistration,
  parseExpiryDate
} = require('./validation');
const upload = multer({ dest: path.join(os.tmpdir(), 'vahan-saathi-imports'), limits: { fileSize: 15 * 1024 * 1024 } });
const publicDir = path.join(__dirname, '../public');
const MAX_IMPORT_ROWS = 10000;
function dateAfter(value, days) {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day + days);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

function valueAsText(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return parseExpiryDate(value) || '';
  if (typeof value === 'object') {
    if (value.text !== undefined) return String(value.text).trim();
    if (value.result !== undefined) return valueAsText(value.result);
    return '';
  }
  return String(value).trim();
}

async function readImportRows(file) {
  const extension = path.extname(file.originalname).toLowerCase();
  if (extension === '.csv') {
    try {
      const rows = parse(fs.readFileSync(file.path), { columns: true, skip_empty_lines: true, bom: true, trim: true });
      if (rows.length > MAX_IMPORT_ROWS) throw Object.assign(new Error(`Imports are limited to ${MAX_IMPORT_ROWS} rows.`), { status: 413 });
      return rows;
    } catch (error) {
      if (error.status) throw error;
      throw Object.assign(new Error('The CSV file is malformed or unreadable.'), { status: 400 });
    }
  }
  if (extension !== '.xlsx') throw new Error('Only .csv and .xlsx files are supported.');

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.readFile(file.path);
  } catch {
    throw Object.assign(new Error('The Excel workbook is malformed or unreadable.'), { status: 400 });
  }
  const worksheet = workbook.worksheets[0];
  if (!worksheet || worksheet.rowCount < 2) throw new Error('The workbook has no data rows.');
  if (worksheet.rowCount - 1 > MAX_IMPORT_ROWS) {
    throw Object.assign(new Error(`Imports are limited to ${MAX_IMPORT_ROWS} rows.`), { status: 413 });
  }
  const headers = worksheet.getRow(1).values.slice(1).map(valueAsText);
  return worksheet.getRows(2, worksheet.rowCount - 1)
    .filter((row) => row.values.slice(1).some((value) => value !== null && value !== undefined && value !== ''))
    .map((row) => Object.fromEntries(headers.map((header, index) => [header, row.getCell(index + 1).value])));
}

function startServer({ onReminder = () => {} } = {}) {
  const app = express();
  app.disable('x-powered-by'); app.use(helmet({ contentSecurityPolicy: false }));
  app.use(express.json({ limit: '2mb' }));
  app.use(morgan('tiny'));
  app.use(express.static(publicDir));
  const activity = (kind, message) => db.prepare('INSERT INTO activity(kind,message) VALUES(?,?)').run(kind, message);
  const today = () => todayInTimezone();
  app.get('/api/health', (_req,res) => res.json({ ok:true, app:'Vahan Saathi Desk', time:new Date().toISOString() }));
  app.get('/api/dashboard', (_req,res) => {
    const todayDate = today();
    const counts = {
      clients: db.prepare('SELECT COUNT(*) n FROM clients').get().n,
      vehicles: db.prepare('SELECT COUNT(*) n FROM vehicles').get().n,
      documents: db.prepare('SELECT COUNT(*) n FROM documents').get().n,
      dueSoon: db.prepare('SELECT COUNT(*) n FROM documents WHERE expiry_date >= ? AND expiry_date <= ?').get(todayDate, dateAfter(todayDate, 30)).n,
      expired: db.prepare('SELECT COUNT(*) n FROM documents WHERE expiry_date < ?').get(todayDate).n
    };
    const upcoming = db.prepare(`SELECT d.id,d.doc_type,d.expiry_date,d.policy_number,v.registration,v.make_model,c.name client_name,c.phone,
      CAST(julianday(d.expiry_date)-julianday(?) AS INTEGER) days_left
      FROM documents d JOIN vehicles v ON v.id=d.vehicle_id JOIN clients c ON c.id=v.client_id
      ORDER BY d.expiry_date LIMIT 12`).all(todayDate);
    const recent = db.prepare('SELECT * FROM activity ORDER BY id DESC LIMIT 8').all();
    res.json({ counts, upcoming, recent });
  });
  app.get('/api/clients', (_req,res) => res.json(db.prepare(`SELECT c.*,COUNT(DISTINCT v.id) vehicle_count FROM clients c LEFT JOIN vehicles v ON v.client_id=c.id GROUP BY c.id ORDER BY c.name`).all()));
  app.get('/api/vehicles', (_req,res) => res.json(db.prepare(`SELECT v.*,c.name client_name,c.phone FROM vehicles v JOIN clients c ON c.id=v.client_id ORDER BY v.registration`).all()));
  app.get('/api/documents', (_req,res) => res.json(db.prepare(`SELECT d.*,v.registration,v.make_model,c.name client_name,c.phone,
    CAST(julianday(d.expiry_date)-julianday(?) AS INTEGER) days_left
    FROM documents d JOIN vehicles v ON v.id=d.vehicle_id JOIN clients c ON c.id=v.client_id ORDER BY d.expiry_date`).all(today())));
  app.post('/api/clients', (req,res) => {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const { name, phone: rawPhone, email = '', city = '', notes = '' } = body;
    const normalizedPhone = normalizePhone(rawPhone);
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 120 || !normalizedPhone) {
      return res.status(400).json({ error:'Client name and a valid 10-digit Indian phone number are required.' });
    }
    if (typeof email !== 'string' || typeof city !== 'string' || typeof notes !== 'string') {
      return res.status(400).json({error:'Email, city and notes must be text values.'});
    }
    if (!isValidEmail(email)) return res.status(400).json({ error:'Enter a valid email address.' });
    if (email.length > 254 || city.length > 120 || notes.length > 2000) {
      return res.status(400).json({error:'Email, city or notes exceed the allowed length.'});
    }
    const duplicate = db.prepare('SELECT id FROM clients WHERE phone=? AND lower(trim(name))=lower(trim(?))').get(normalizedPhone, name.trim());
    if (duplicate) return res.status(409).json({ error:'This client with the same phone number already exists.' });
    const info = db.transaction(() => {
      const result = db.prepare('INSERT INTO clients(name,phone,email,city,notes) VALUES(?,?,?,?,?)')
        .run(name.trim(), normalizedPhone, email.trim(), city.trim(), notes.trim());
      activity('client',`Added client ${name.trim()}`);
      return result;
    })();
    res.status(201).json({ id:info.lastInsertRowid });
  });
  app.patch('/api/clients/:id', (req,res) => {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const { name, phone: rawPhone, email = '', city = '', notes = '' } = body;
    const phone = normalizePhone(rawPhone);
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({error:'Invalid client ID.'});
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 120 || !phone) {
      return res.status(400).json({error:'Client name and a valid 10-digit Indian phone number are required.'});
    }
    if ([email, city, notes].some((value) => typeof value !== 'string')) {
      return res.status(400).json({error:'Email, city and notes must be text values.'});
    }
    if (!isValidEmail(email)) return res.status(400).json({error:'Enter a valid email address.'});
    if (email.length > 254 || city.length > 120 || notes.length > 2000) {
      return res.status(400).json({error:'Email, city or notes exceed the allowed length.'});
    }
    const conflict = db.prepare('SELECT id FROM clients WHERE id<>? AND phone=? AND lower(trim(name))=lower(trim(?))')
      .get(id, phone, name.trim());
    if (conflict) return res.status(409).json({error:'Another client with the same name and phone number already exists.'});
    const result = db.transaction(() => {
      const update = db.prepare('UPDATE clients SET name=?,phone=?,email=?,city=?,notes=? WHERE id=?')
        .run(name.trim(), phone, email.trim(), city.trim(), notes.trim(), id);
      if (update.changes) activity('client',`Updated client ${name.trim()}`);
      return update;
    })();
    if (!result.changes) return res.status(404).json({error:'Client not found.'});
    res.json({ok:true});
  });
  app.delete('/api/clients/:id', (req,res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({error:'Invalid client ID.'});
    const result = db.transaction(() => {
      const client = db.prepare('SELECT name FROM clients WHERE id=?').get(id);
      if (!client) return null;
      const counts = db.prepare(`SELECT COUNT(DISTINCT v.id) vehicles,COUNT(d.id) documents
        FROM vehicles v LEFT JOIN documents d ON d.vehicle_id=v.id WHERE v.client_id=?`).get(id);
      db.prepare('DELETE FROM clients WHERE id=?').run(id);
      activity('client',`Deleted client ${client.name}`);
      return counts;
    })();
    if (!result) return res.status(404).json({error:'Client not found.'});
    res.json({ok:true,deleted:result});
  });
  app.post('/api/vehicles', (req,res) => {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const { client_id, registration: rawRegistration, make_model = '', vehicle_type = '', year = null, notes = '' } = body;
    const registration = normalizeRegistration(rawRegistration);
    if (!Number.isSafeInteger(Number(client_id)) || Number(client_id) < 1 || !registration) {
      return res.status(400).json({error:'Choose a client and enter a valid registration number.'});
    }
    if ([make_model, vehicle_type, notes].some((value) => typeof value !== 'string')) {
      return res.status(400).json({error:'Vehicle details must be text values.'});
    }
    if ([make_model, vehicle_type, notes].some((value) => value.length > 2000)) {
      return res.status(400).json({error:'Vehicle details exceed the allowed length.'});
    }
    const duplicate = db.prepare(`SELECT id FROM vehicles
      WHERE upper(replace(replace(registration, ' ', ''), '-', ''))=?`).get(registration);
    if (duplicate) return res.status(409).json({error:'That registration number already exists.'});
    if (!db.prepare('SELECT id FROM clients WHERE id=?').get(Number(client_id))) {
      return res.status(404).json({error:'Client not found.'});
    }
    const parsedYear = year === '' || year === null ? null : Number(year);
    if (parsedYear !== null && (!Number.isInteger(parsedYear) || parsedYear < 1950 || parsedYear > new Date().getFullYear() + 1)) {
      return res.status(400).json({error:'Enter a valid vehicle manufacturing year.'});
    }
    const info = db.transaction(() => {
      const result = db.prepare('INSERT INTO vehicles(client_id,registration,make_model,vehicle_type,year,notes) VALUES(?,?,?,?,?,?)')
        .run(Number(client_id), registration, make_model.trim(), vehicle_type.trim(), parsedYear, notes.trim());
      activity('vehicle',`Added vehicle ${registration}`);
      return result;
    })();
    res.status(201).json({id:info.lastInsertRowid});
  });
  app.patch('/api/vehicles/:id', (req,res) => {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const { client_id, registration: rawRegistration, make_model = '', vehicle_type = '', year = null, notes = '' } = body;
    const id = Number(req.params.id);
    const registration = normalizeRegistration(rawRegistration);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({error:'Invalid vehicle ID.'});
    if (!Number.isSafeInteger(Number(client_id)) || Number(client_id) < 1 || !registration) {
      return res.status(400).json({error:'Choose a client and enter a valid registration number.'});
    }
    if ([make_model, vehicle_type, notes].some((value) => typeof value !== 'string' || value.length > 2000)) {
      return res.status(400).json({error:'Vehicle details must be text and within the allowed length.'});
    }
    const duplicate = db.prepare(`SELECT id FROM vehicles
      WHERE id<>? AND upper(replace(replace(registration, ' ', ''), '-', ''))=?`).get(id, registration);
    if (duplicate) return res.status(409).json({error:'That registration number already exists.'});
    if (!db.prepare('SELECT id FROM clients WHERE id=?').get(Number(client_id))) {
      return res.status(404).json({error:'Client not found.'});
    }
    const parsedYear = year === '' || year === null ? null : Number(year);
    if (parsedYear !== null && (!Number.isInteger(parsedYear) || parsedYear < 1950 || parsedYear > new Date().getFullYear() + 1)) {
      return res.status(400).json({error:'Enter a valid vehicle manufacturing year.'});
    }
    const result = db.transaction(() => {
      const update = db.prepare(`UPDATE vehicles SET client_id=?,registration=?,make_model=?,vehicle_type=?,year=?,notes=?
        WHERE id=?`).run(Number(client_id), registration, make_model.trim(), vehicle_type.trim(), parsedYear, notes.trim(), id);
      if (update.changes) activity('vehicle',`Updated vehicle ${registration}`);
      return update;
    })();
    if (!result.changes) return res.status(404).json({error:'Vehicle not found.'});
    res.json({ok:true});
  });
  app.delete('/api/vehicles/:id', (req,res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({error:'Invalid vehicle ID.'});
    const result = db.transaction(() => {
      const vehicle = db.prepare('SELECT registration FROM vehicles WHERE id=?').get(id);
      if (!vehicle) return null;
      const documents = db.prepare('SELECT COUNT(*) count FROM documents WHERE vehicle_id=?').get(id).count;
      db.prepare('DELETE FROM vehicles WHERE id=?').run(id);
      activity('vehicle',`Deleted vehicle ${vehicle.registration}`);
      return documents;
    })();
    if (result === null) return res.status(404).json({error:'Vehicle not found.'});
    res.json({ok:true,deleted:{documents:result}});
  });
  app.post('/api/documents', (req,res) => {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const { vehicle_id, doc_type: rawType, expiry_date, policy_number = '', provider = '', notes = '' } = body;
    const docType = normalizeDocumentType(rawType);
    if (!Number.isSafeInteger(Number(vehicle_id)) || Number(vehicle_id) < 1 || !docType || !isValidIsoDate(expiry_date)) {
      return res.status(400).json({error:'Choose a vehicle and supported document type, and enter a valid expiry date.'});
    }
    if ([policy_number, provider, notes].some((value) => typeof value !== 'string')) {
      return res.status(400).json({error:'Policy number, provider and notes must be text values.'});
    }
    if ([policy_number, provider, notes].some((value) => value.length > 2000)) {
      return res.status(400).json({error:'Document details exceed the allowed length.'});
    }
    if (!db.prepare('SELECT id FROM vehicles WHERE id=?').get(Number(vehicle_id))) {
      return res.status(404).json({error:'Vehicle not found.'});
    }
    const duplicate = db.prepare('SELECT id FROM documents WHERE vehicle_id=? AND doc_type=? AND expiry_date=?')
      .get(Number(vehicle_id), docType, expiry_date);
    if (duplicate) return res.status(409).json({error:'This document type and expiry date already exist for the selected vehicle.'});
    const info = db.transaction(() => {
      const result = db.prepare('INSERT INTO documents(vehicle_id,doc_type,expiry_date,policy_number,provider,notes) VALUES(?,?,?,?,?,?)')
        .run(Number(vehicle_id), docType, expiry_date, policy_number.trim(), provider.trim(), notes.trim());
      activity('document',`Added ${docType} expiry for vehicle ID ${vehicle_id}`);
      return result;
    })();
    let warning;
    try {
      generateReminders(onReminder);
    } catch (error) {
      console.error('Document was saved, but reminder generation failed:', error);
      warning = 'Document saved, but reminder generation failed. Run a reminder check or restart the app.';
    }
    res.status(201).json({id:info.lastInsertRowid,warning});
  });
  app.patch('/api/documents/:id', (req,res) => {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const { vehicle_id, doc_type: rawType, expiry_date, policy_number = '', provider = '', notes = '' } = body;
    const id = Number(req.params.id);
    const docType = normalizeDocumentType(rawType);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({error:'Invalid document ID.'});
    if (!Number.isSafeInteger(Number(vehicle_id)) || Number(vehicle_id) < 1 || !docType || !isValidIsoDate(expiry_date)) {
      return res.status(400).json({error:'Choose a vehicle and supported document type, and enter a valid expiry date.'});
    }
    if ([policy_number, provider, notes].some((value) => typeof value !== 'string' || value.length > 2000)) {
      return res.status(400).json({error:'Document details must be text and within the allowed length.'});
    }
    if (!db.prepare('SELECT id FROM vehicles WHERE id=?').get(Number(vehicle_id))) {
      return res.status(404).json({error:'Vehicle not found.'});
    }
    const duplicate = db.prepare(`SELECT id FROM documents
      WHERE id<>? AND vehicle_id=? AND doc_type=? AND expiry_date=?`).get(id, Number(vehicle_id), docType, expiry_date);
    if (duplicate) return res.status(409).json({error:'This document type and expiry date already exist for the selected vehicle.'});
    const result = db.transaction(() => {
      const current = db.prepare('SELECT vehicle_id,doc_type,expiry_date FROM documents WHERE id=?').get(id);
      if (!current) return null;
      const update = db.prepare(`UPDATE documents SET vehicle_id=?,doc_type=?,expiry_date=?,policy_number=?,provider=?,notes=?
        WHERE id=?`).run(Number(vehicle_id), docType, expiry_date, policy_number.trim(), provider.trim(), notes.trim(), id);
      if (update.changes && (current.vehicle_id !== Number(vehicle_id) || current.doc_type !== docType || current.expiry_date !== expiry_date)) {
        db.prepare("UPDATE reminders SET status='renewed' WHERE document_id=?").run(id);
      }
      if (update.changes) activity('document',`Updated ${docType} expiry for vehicle ID ${vehicle_id}`);
      return update;
    })();
    if (!result || !result.changes) return res.status(404).json({error:'Document not found.'});
    let warning;
    try {
      generateReminders(onReminder);
    } catch (error) {
      console.error('Document was updated, but reminder generation failed:', error);
      warning = 'Document updated, but reminder generation failed. Run a reminder check or restart the app.';
    }
    res.json({ok:true,warning});
  });
  app.delete('/api/documents/:id', (req,res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({error:'Invalid document ID.'});
    const result = db.transaction(() => {
      const document = db.prepare('SELECT doc_type FROM documents WHERE id=?').get(id);
      if (!document) return null;
      const reminders = db.prepare('SELECT COUNT(*) count FROM reminders WHERE document_id=?').get(id).count;
      db.prepare('DELETE FROM documents WHERE id=?').run(id);
      activity('document',`Deleted ${document.doc_type} document #${id}`);
      return reminders;
    })();
    if (result === null) return res.status(404).json({error:'Document not found.'});
    res.json({ok:true,deleted:{reminders:result}});
  });
  app.patch('/api/documents/:id/renew', (req,res) => {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const { expiry_date,policy_number='' }=body;
    if (!isValidIsoDate(expiry_date) || typeof policy_number !== 'string') return res.status(400).json({error:'Enter a valid expiry date and policy number.'});
    const info = db.transaction(() => {
      const result = db.prepare('UPDATE documents SET expiry_date=?,policy_number=? WHERE id=?').run(expiry_date,policy_number.trim(),req.params.id);
      if (result.changes) {
        db.prepare("UPDATE reminders SET status='renewed' WHERE document_id=?").run(req.params.id);
        activity('renewal',`Document #${req.params.id} marked renewed through ${expiry_date}`);
      }
      return result;
    })();
    if (!info.changes) return res.status(404).json({error:'Document not found.'});
    let warning;
    try {
      generateReminders(onReminder);
    } catch (error) {
      console.error('Renewal was saved, but reminder generation failed:', error);
      warning = 'Renewal saved, but reminder generation failed. Run a reminder check or restart the app.';
    }
    res.json({ok:true,warning});
  });
  app.patch('/api/reminders/:id/status', (req,res) => {
    const allowed=['pending','contacted','completed','dismissed'];
    const status = req.body && typeof req.body === 'object' ? req.body.status : undefined;
    if (!allowed.includes(status)) return res.status(400).json({error:'Invalid reminder status.'});
    const result = db.prepare('UPDATE reminders SET status=? WHERE id=?').run(status,req.params.id);
    if (!result.changes) return res.status(404).json({error:'Reminder not found.'});
    res.json({ok:true});
  });
  app.get('/api/reminders', (_req,res) => res.json(db.prepare(`SELECT r.*,d.doc_type,d.expiry_date,v.registration,c.name client_name,c.phone FROM reminders r JOIN documents d ON d.id=r.document_id JOIN vehicles v ON v.id=d.vehicle_id JOIN clients c ON c.id=v.client_id ORDER BY r.created_at DESC LIMIT 200`).all()));
  app.post('/api/reminders/run', (_req,res) => res.json(generateReminders(onReminder)));
  app.get('/api/backup', async (_req,res,next) => {
    const filePath = path.join(os.tmpdir(), `vahan-saathi-${randomUUID()}.sqlite`);
    const filename = `vahan-saathi-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`;
    try {
      const check = db.pragma('quick_check');
      if (check.length !== 1 || check[0].quick_check !== 'ok') {
        throw new Error('The database integrity check failed; no backup was created.');
      }
      await db.backup(filePath);
      res.download(filePath, filename, (error) => {
        fs.promises.unlink(filePath).catch((cleanupError) => {
          if (cleanupError.code !== 'ENOENT') console.error('Unable to remove temporary database backup:', cleanupError);
        });
        if (error) {
          console.error('Unable to deliver database backup:', error);
          if (!res.headersSent) next(error);
        }
      });
    } catch (error) {
      fs.promises.unlink(filePath).catch((cleanupError) => {
        if (cleanupError.code !== 'ENOENT') console.error('Unable to remove temporary database backup:', cleanupError);
      });
      next(error);
    }
  });
  app.post('/api/import', upload.single('file'), async (req,res,next) => {
    if (!req.file) return res.status(400).json({error:'Choose a CSV or Excel file.'});
    const cleanupUpload = () => fs.promises.unlink(req.file.path).catch((error) => {
      if (error.code !== 'ENOENT') console.error('Unable to remove temporary import file:', error);
    });
    try {
      const rows = await readImportRows(req.file);
      const normalizeRow = (row) => Object.fromEntries(Object.entries(row)
        .map(([key, value]) => [String(key).toLowerCase().trim().replace(/[\s_-]+/g, ''), value]));
      const pick = (row, ...keys) => {
        for (const key of keys) {
          if (row[key] !== undefined && row[key] !== null && row[key] !== '') return row[key];
        }
        return '';
      };
      let imported = 0;
      let skipped = 0;
      let duplicates = 0;
      const errors = [];
      const report = (rowNumber, message) => {
        skipped++;
        if (errors.length < 20) errors.push(`Row ${rowNumber}: ${message}`);
      };
      const findClient = db.prepare('SELECT id,name,phone FROM clients WHERE lower(trim(name))=lower(trim(?))');
      const findVehicle = db.prepare(`SELECT v.id,v.client_id,c.phone FROM vehicles v JOIN clients c ON c.id=v.client_id
        WHERE upper(replace(replace(v.registration, ' ', ''), '-', ''))=?`);
      const findDocument = db.prepare('SELECT id FROM documents WHERE vehicle_id=? AND doc_type=? AND expiry_date=?');
      const insertClient = db.prepare('INSERT INTO clients(name,phone,email,city) VALUES(?,?,?,?)');
      const insertVehicle = db.prepare('INSERT INTO vehicles(client_id,registration,make_model,vehicle_type) VALUES(?,?,?,?)');
      const insertDocument = db.prepare('INSERT INTO documents(vehicle_id,doc_type,expiry_date,policy_number,provider) VALUES(?,?,?,?,?)');

      const importTransaction = db.transaction(() => {
        rows.forEach((raw, index) => {
        const row = normalizeRow(raw);
        const name = valueAsText(pick(row, 'clientname', 'customername', 'name', 'ownername'));
        const phone = normalizePhone(valueAsText(pick(row, 'phone', 'mobile', 'mobileno', 'contact')));
        const registration = normalizeRegistration(valueAsText(pick(row, 'registration', 'registrationnumber', 'vehiclenumber', 'regno', 'vehicle')));
        const docType = normalizeDocumentType(valueAsText(pick(row, 'documenttype', 'doctype', 'document', 'paperwork')));
        const expiry = parseExpiryDate(pick(row, 'expirydate', 'expiry', 'validtill', 'validupto'));
        const email = valueAsText(pick(row, 'email'));
        if (!name || !phone || !registration || !docType || !expiry) {
          report(index + 2, 'missing or invalid client name, 10-digit Indian phone number, registration, supported document type or expiry date');
          return;
        }
        if (!isValidEmail(email)) {
          report(index + 2, 'invalid email address');
          return;
        }

        let vehicle = findVehicle.get(registration);
        let client;
        if (vehicle) {
          if (normalizePhone(vehicle.phone) !== phone) {
            report(index + 2, `registration ${registration} is already linked to a different customer`);
            return;
          }
          if (findDocument.get(vehicle.id, docType, expiry)) {
            duplicates++;
            report(index + 2, `duplicate ${docType} document for ${registration}`);
            return;
          }
          client = db.prepare('SELECT id FROM clients WHERE id=?').get(vehicle.client_id);
        } else {
          client = findClient.all(name).find((candidate) => normalizePhone(candidate.phone) === phone);
          if (!client) {
            const clientResult = insertClient.run(name, phone, email, valueAsText(pick(row, 'city')));
            client = { id: clientResult.lastInsertRowid };
          }
          const vehicleResult = insertVehicle.run(
            client.id,
            registration,
            valueAsText(pick(row, 'makemodel', 'model')),
            valueAsText(pick(row, 'vehicletype'))
          );
          vehicle = { id: vehicleResult.lastInsertRowid };
        }

        insertDocument.run(
          vehicle.id,
          docType,
          expiry,
          valueAsText(pick(row, 'policynumber', 'policy')),
          valueAsText(pick(row, 'provider', 'insurer'))
        );
        imported++;
        });
        activity('import',`Imported ${imported} row(s); skipped ${skipped}; duplicates ${duplicates}`);
      });
      importTransaction();
      await cleanupUpload();
      const warnings = [];
      try {
        generateReminders(onReminder);
      } catch (error) {
        console.error('Import completed, but reminder generation failed:', error);
        warnings.push('Import completed, but reminder generation failed. Run a reminder check or restart the app.');
      }
      res.json({imported,skipped,duplicates,errors,warnings});
    } catch (error) {
      await cleanupUpload();
      if (error.status || (typeof error.code === 'string' && error.code.startsWith('CSV_'))) {
        return res.status(error.status || 400).json({error:error.message});
      }
      next(error);
    }
  });
  app.get('/api/export', async (_req,res,next) => {
    try {
      const rows=db.prepare(`SELECT c.name AS client_name,c.phone,c.email,v.registration,v.make_model,v.vehicle_type,d.doc_type,d.expiry_date,d.policy_number,d.provider,d.notes FROM documents d JOIN vehicles v ON v.id=d.vehicle_id JOIN clients c ON c.id=v.client_id ORDER BY d.expiry_date`).all();
      const workbook = new ExcelJS.Workbook();
      const worksheet = workbook.addWorksheet('Vehicle Documents');
      worksheet.columns = rows.length
        ? Object.keys(rows[0]).map((key) => ({ header: key, key, width: Math.min(Math.max(key.length + 4, 16), 32) }))
        : ['client_name','phone','email','registration','make_model','vehicle_type','doc_type','expiry_date','policy_number','provider','notes']
          .map((key) => ({ header: key, key, width: Math.min(Math.max(key.length + 4, 16), 32) }));
      worksheet.addRows(rows);
      const buffer = await workbook.xlsx.writeBuffer();
      res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition','attachment; filename="vahan-saathi-export.xlsx"');
      res.send(Buffer.from(buffer));
    } catch (error) {
      next(error);
    }
  });
  app.get('*', (_req,res)=>res.sendFile(path.join(publicDir,'index.html')));
  app.use((error, _req, res, _next) => {
    if (error.type === 'entity.parse.failed') return res.status(400).json({error:'Request body contains invalid JSON.'});
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 500 ? error.status : 500;
    if (status === 500) console.error('Unhandled request error:', error);
    res.status(status).json({error:status === 500 ? 'Internal server error.' : error.message});
  });
  const port=Number(process.env.APP_PORT||3847), host=process.env.APP_HOST||'127.0.0.1';
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('APP_PORT must be an integer between 1 and 65535.');
  if (host !== '127.0.0.1') throw new Error('APP_HOST must remain 127.0.0.1 to keep the local API private.');
  const http=app.listen(port,host);
  let job;
  return new Promise((resolve,reject)=>{
    http.once('listening',()=>{
      try {
        job=startReminderJob(onReminder);
        resolve({app,port:http.address().port,close:()=>new Promise((closeResolve,closeReject)=>{
          job.stop();
          http.close((error)=>{
            if (error) return closeReject(error);
            db.close();
            closeResolve();
          });
        })});
      } catch (error) {
        http.close();
        reject(error);
      }
    });
    http.once('error',reject);
  });
}
module.exports={startServer};
if(require.main===module) startServer()
  .then(s=>console.log(`Vahan Saathi Desk running at http://127.0.0.1:${s.port}`))
  .catch((error)=>{console.error('Unable to start Vahan Saathi Desk:',error);process.exitCode=1;});
