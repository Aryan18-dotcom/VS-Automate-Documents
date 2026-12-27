const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

async function freePort() {
  const listener = net.createServer();
  await new Promise((resolve, reject) => listener.listen(0, '127.0.0.1', resolve).once('error', reject));
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  return port;
}

test('API validates and imports records safely and creates a readable backup', async (t) => {
  const originalCwd = process.cwd();
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vahan-saathi-test-'));
  const environment = {
    APP_PORT: process.env.APP_PORT,
    APP_HOST: process.env.APP_HOST,
    APP_TIMEZONE: process.env.APP_TIMEZONE,
    REMINDER_DAYS: process.env.REMINDER_DAYS
  };
  process.chdir(tempDir);
  process.env.APP_PORT = String(await freePort());
  process.env.APP_HOST = '127.0.0.1';
  process.env.APP_TIMEZONE = 'Asia/Kolkata';
  delete process.env.REMINDER_DAYS;
  const { startServer } = require('../server');
  const { todayInTimezone } = require('../server/dates');
  let server;
  const notifications = [];
  t.after(async () => {
    if (server) await server.close();
    process.chdir(originalCwd);
    for (const [key, value] of Object.entries(environment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  server = await startServer({ onReminder: (notification) => notifications.push(notification) });
  const baseUrl = `http://127.0.0.1:${server.port}`;
  const health = await fetch(`${baseUrl}/api/health`);
  assert.equal(health.status, 200);

  const malformedJson = await fetch(`${baseUrl}/api/clients`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{'
  });
  assert.equal(malformedJson.status, 400);
  assert.match((await malformedJson.json()).error, /invalid JSON/i);

  const invalidDocument = await fetch(`${baseUrl}/api/documents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ vehicle_id: 1, doc_type: 'Insurance', expiry_date: '2027-02-30' })
  });
  assert.equal(invalidDocument.status, 400);

  const csv = [
    'Client Name,Phone,Registration,Document Type,Expiry Date',
    'Rina Patel,9876543210,GJ05AB1234,Insurance,2027-03-31',
    'Rina Patel,+91 98765-43210,GJ05AB1234,Insurance,2027-03-31',
    'Another Owner,9123456789,GJ05AB1234,PUC,2027-04-30',
    'Rina Patel,9876543210,GJ05CD5678,PUC,2027-02-30'
  ].join('\n');
  const form = new FormData();
  form.append('file', new Blob([csv], { type: 'text/csv' }), 'records.csv');
  const importedResponse = await fetch(`${baseUrl}/api/import`, { method: 'POST', body: form });
  assert.equal(importedResponse.status, 200);
  assert.deepEqual(await importedResponse.json(), {
    imported: 1,
    skipped: 3,
    duplicates: 1,
    errors: [
      'Row 3: duplicate Insurance document for GJ05AB1234',
      'Row 4: registration GJ05AB1234 is already linked to a different customer',
      'Row 5: missing or invalid client name, 10-digit Indian phone number, registration, supported document type or expiry date'
    ],
    warnings: []
  });

  const clients = await (await fetch(`${baseUrl}/api/clients`)).json();
  let vehicles = await (await fetch(`${baseUrl}/api/vehicles`)).json();
  let documents = await (await fetch(`${baseUrl}/api/documents`)).json();
  assert.equal(clients.length, 1);
  assert.equal(clients[0].phone, '9876543210');
  assert.equal(vehicles.length, 1);
  assert.equal(documents.length, 1);

  const ExcelJS = require('exceljs');
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('Records');
  worksheet.addRow(['Client Name', 'Phone', 'Registration', 'Document Type', 'Expiry Date']);
  const [todayYear, todayMonth, todayDay] = todayInTimezone().split('-').map(Number);
  const excelExpiry = new Date(0);
  excelExpiry.setUTCFullYear(todayYear, todayMonth - 1, todayDay + 90);
  const excelSerial = (Date.UTC(excelExpiry.getUTCFullYear(), excelExpiry.getUTCMonth(), excelExpiry.getUTCDate()) - Date.UTC(1899, 11, 30)) / 86400000;
  const excelExpiryIso = `${excelExpiry.getUTCFullYear()}-${String(excelExpiry.getUTCMonth() + 1).padStart(2, '0')}-${String(excelExpiry.getUTCDate()).padStart(2, '0')}`;
  worksheet.addRow(['Rina Patel', '9876543210', 'GJ05CD5678', 'PUC', excelSerial]);
  const excelForm = new FormData();
  excelForm.append('file', new Blob([await workbook.xlsx.writeBuffer()]), 'records.xlsx');
  const excelImport = await fetch(`${baseUrl}/api/import`, { method: 'POST', body: excelForm });
  assert.deepEqual(await excelImport.json(), { imported: 1, skipped: 0, duplicates: 0, errors: [], warnings: [] });

  vehicles = await (await fetch(`${baseUrl}/api/vehicles`)).json();
  documents = await (await fetch(`${baseUrl}/api/documents`)).json();
  assert.ok(documents.some((document) => document.expiry_date === excelExpiryIso));
  const expiryDate = (() => {
    const [year, month, day] = todayInTimezone().split('-').map(Number);
    const date = new Date(0);
    date.setUTCFullYear(year, month - 1, day + 7);
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
  })();
  const reminderDocument = await fetch(`${baseUrl}/api/documents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ vehicle_id: vehicles[0].id, doc_type: 'PUC', expiry_date: expiryDate })
  });
  assert.equal(reminderDocument.status, 201);
  assert.equal(notifications.length, 3);
  assert.ok(notifications.every(({ body }) => body.includes(`expires ${expiryDate}`)));
  const repeatedCheck = await fetch(`${baseUrl}/api/reminders/run`, { method: 'POST' });
  assert.deepEqual(await repeatedCheck.json(), { created: 0 });

  documents = await (await fetch(`${baseUrl}/api/documents`)).json();
  assert.equal(vehicles.length, 2);
  assert.equal(documents.length, 3);

  const duplicateDocument = await fetch(`${baseUrl}/api/documents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ vehicle_id: vehicles[0].id, doc_type: 'PUC', expiry_date: expiryDate })
  });
  assert.equal(duplicateDocument.status, 409);

  const updateClient = await fetch(`${baseUrl}/api/clients/${clients[0].id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Rina Patel Updated', phone: '9876543210', email: '', city: 'Surat', notes: '' })
  });
  assert.equal(updateClient.status, 200);
  const importedVehicle = vehicles.find((vehicle) => vehicle.registration === 'GJ05CD5678');
  const updateVehicle = await fetch(`${baseUrl}/api/vehicles/${importedVehicle.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: clients[0].id,
      registration: importedVehicle.registration,
      make_model: 'Updated model',
      vehicle_type: 'Car',
      year: '',
      notes: ''
    })
  });
  assert.equal(updateVehicle.status, 200);
  const excelDocument = documents.find((document) => document.expiry_date === excelExpiryIso);
  const updateDocument = await fetch(`${baseUrl}/api/documents/${excelDocument.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      vehicle_id: importedVehicle.id,
      doc_type: 'PUC',
      expiry_date: excelExpiryIso,
      policy_number: '',
      provider: '',
      notes: 'Reviewed'
    })
  });
  assert.equal(updateDocument.status, 200);
  const deletedDocument = await fetch(`${baseUrl}/api/documents/${excelDocument.id}`, { method: 'DELETE' });
  assert.deepEqual(await deletedDocument.json(), { ok: true, deleted: { reminders: 0 } });
  const vehicleDocument = await fetch(`${baseUrl}/api/documents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ vehicle_id: importedVehicle.id, doc_type: 'Other', expiry_date: excelExpiryIso })
  });
  assert.equal(vehicleDocument.status, 201);
  const deletedVehicle = await fetch(`${baseUrl}/api/vehicles/${importedVehicle.id}`, { method: 'DELETE' });
  assert.deepEqual(await deletedVehicle.json(), { ok: true, deleted: { documents: 1 } });

  const exportResponse = await fetch(`${baseUrl}/api/export`);
  assert.equal(exportResponse.status, 200);
  assert.match(exportResponse.headers.get('content-type'), /spreadsheetml/);
  const exportedWorkbook = new ExcelJS.Workbook();
  await exportedWorkbook.xlsx.load(Buffer.from(await exportResponse.arrayBuffer()));
  assert.equal(exportedWorkbook.worksheets[0].rowCount, 3);

  const backupResponse = await fetch(`${baseUrl}/api/backup`);
  assert.equal(backupResponse.status, 200);
  const backup = Buffer.from(await backupResponse.arrayBuffer());
  assert.equal(backup.subarray(0, 15).toString(), 'SQLite format 3');

  const deletedClient = await fetch(`${baseUrl}/api/clients/${clients[0].id}`, { method: 'DELETE' });
  assert.deepEqual(await deletedClient.json(), { ok: true, deleted: { vehicles: 1, documents: 2 } });
  assert.equal((await (await fetch(`${baseUrl}/api/clients`)).json()).length, 0);
  assert.equal((await (await fetch(`${baseUrl}/api/vehicles`)).json()).length, 0);
  assert.equal((await (await fetch(`${baseUrl}/api/documents`)).json()).length, 0);
  assert.equal((await (await fetch(`${baseUrl}/api/reminders`)).json()).length, 0);
});
