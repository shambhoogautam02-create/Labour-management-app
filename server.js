
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');

const PORT = process.env.PORT || 8080;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';
const DATABASE_URL = process.env.DATABASE_URL || '';

if (!ADMIN_TOKEN) {
  console.error('ADMIN_TOKEN is missing');
  process.exit(1);
}

if (!DATABASE_URL) {
  console.error('DATABASE_URL is missing');
  process.exit(1);
}

const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production'
    ? { rejectUnauthorized: false }
    : false
});

let db = {
  workers: [],
  attendance: [],
  payments: []
};

const sessions = new Map();

const DB_FILE = path.join(__dirname, 'gautam-labour-data.json');

async function initDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_state (
      id INTEGER PRIMARY KEY,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  const result = await pool.query(
    'SELECT data FROM app_state WHERE id = 1'
  );

  if (result.rows.length > 0) {
    db = result.rows[0].data;
  } else {
    let initialData = {
      workers: [],
      attendance: [],
      payments: []
    };

    if (fs.existsSync(DB_FILE)) {
      try {
        initialData = JSON.parse(
          fs.readFileSync(DB_FILE, 'utf8')
        );
      } catch (e) {
        console.error('Old data file could not be read');
      }
    }

    db = {
      workers: Array.isArray(initialData.workers)
        ? initialData.workers : [],
      attendance: Array.isArray(initialData.attendance)
        ? initialData.attendance : [],
      payments: Array.isArray(initialData.payments)
        ? initialData.payments : []
    };

    await pool.query(
      `INSERT INTO app_state (id, data)
       VALUES (1, $1::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [JSON.stringify(db)]
    );
  }

  console.log('PostgreSQL database connected');
}

async function persist() {
  await pool.query(
    `INSERT INTO app_state (id, data, updated_at)
     VALUES (1, $1::jsonb, NOW())
     ON CONFLICT (id)
     DO UPDATE SET
       data = EXCLUDED.data,
       updated_at = NOW()`,
    [JSON.stringify(db)]
  );
}

function send(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, PUT, POST, OPTIONS'
  });

  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';

    req.on('data', chunk => {
      data += chunk;

      if (data.length > 2 * 1024 * 1024) {
        reject(new Error('Request too large'));
        req.destroy();
      }
    });

    req.on('end', () => {
      try {
        resolve(JSON.parse(data || '{}'));
      } catch (e) {
        reject(e);
      }
    });

    req.on('error', reject);
  });
}

function auth(req) {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ')
    ? header.slice(7)
    : '';
}

function workerForPhone(phone) {
  return db.workers.find(w =>
    w.active !== false &&
    String(w.phone || '') === String(phone)
  );
}

function attendanceFor(workerId) {
  return db.attendance.filter(a => a.wid === workerId);
}

function summary(worker) {
  const records = attendanceFor(worker.id);

  const workedDays = records.reduce(
    (total, item) => total + Number(item.days || 0),
    0
  );

  const totalWages = records.reduce(
    (total, item) =>
      total +
      Number(item.days || 0) *
      Number(item.wage ?? worker.wage ?? 0),
    0
  );

  const payments = db.payments
    .filter(p => p.wid === worker.id)
    .sort((a, b) =>
      String(b.date || '').localeCompare(String(a.date || ''))
    );

  const paid = payments.reduce(
    (total, item) => total + Number(item.amount || 0),
    0
  );

  return {
    workedDays,
    attendance: workedDays,
    totalWages,
    paid,
    due: totalWages - paid,
    payments
  };
}

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json'
};

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Methods': 'GET, PUT, POST, OPTIONS'
    });
    return res.end();
  }

  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  try {

    // Manager: get all app data
    if (p === '/api/owner/data' && req.method === 'GET') {
      if (auth(req) !== ADMIN_TOKEN) {
        return send(res, 401, { error: 'Unauthorized' });
      }

      return send(res, 200, {
        workers: db.workers.map(
          ({ passwordHash, passwordSalt, ...worker }) => worker
        ),
        attendance: db.attendance,
        payments: db.payments
      });
    }

    // Manager: save app data
    if (p === '/api/owner/data' && req.method === 'PUT') {
      if (auth(req) !== ADMIN_TOKEN) {
        return send(res, 401, { error: 'Unauthorized' });
      }

      const data = await readBody(req);

      if (
        !Array.isArray(data.workers) ||
        !Array.isArray(data.attendance) ||
        !Array.isArray(data.payments)
      ) {
        return send(res, 400, { error: 'Invalid data format' });
      }

      const oldWorkers = new Map(
        db.workers.map(worker => [worker.id, worker])
      );

      db = {
        workers: data.workers.map(worker => {
          const old = oldWorkers.get(worker.id) || {};

          return {
            ...worker,
            passwordSalt: old.passwordSalt,
            passwordHash: old.passwordHash
          };
        }),
        attendance: data.attendance,
        payments: data.payments
      };

      await persist();

      return send(res, 200, { ok: true });
    }

    // Public attendance chart
    // Only active worker names and attendance are returned.
    if (p === '/api/attendance' && req.method === 'GET') {
      const month = String(
        url.searchParams.get('month') ||
        new Date().toISOString().slice(0, 7)
      );

      if (!/^\d{4}-\d{2}$/.test(month)) {
        return send(res, 400, {
          error: 'Invalid month. Use YYYY-MM.'
        });
      }

      const workers = db.workers
        .filter(worker => worker.active !== false)
        .map(worker => ({
          id: worker.id,
          name: worker.name
        }));

      const activeIds = new Set(
        workers.map(worker => worker.id)
      );

      const attendance = db.attendance
        .filter(item =>
          String(item.date || '').startsWith(month) &&
          activeIds.has(item.wid)
        )
        .map(item => ({
          wid: item.wid,
          date: item.date,
          days: Number(item.days || 0)
        }));

      return send(res, 200, {
        workers,
        attendance
      });
    }

    // Manager: set worker password
    const passwordRoute = p.match(
      /^\/api\/owner\/workers\/([^/]+)\/password$/
    );

    if (passwordRoute && req.method === 'POST') {
      if (auth(req) !== ADMIN_TOKEN) {
        return send(res, 401, { error: 'Unauthorized' });
      }

      const workerId = decodeURIComponent(passwordRoute[1]);

      const worker = db.workers.find(
        item => item.id === workerId
      );

      if (!worker) {
        return send(res, 404, {
          error: 'Worker not found'
        });
      }

      const data = await readBody(req);
      const password = String(data.password || '');

      if (password.length < 6 || password.length > 128) {
        return send(res, 400, {
          error: 'Password must be 6 to 128 characters'
        });
      }

      const salt = crypto.randomBytes(16).toString('hex');

      const hash = crypto
        .scryptSync(password, salt, 64)
        .toString('hex');

      worker.passwordSalt = salt;
      worker.passwordHash = hash;

      await persist();

      return send(res, 200, { ok: true });
    }

    // Worker: login
    if (p === '/api/auth/worker-login' && req.method === 'POST') {
      const data = await readBody(req);

      const phone = String(data.phone || '');
      const password = String(data.password || '');

      const worker = workerForPhone(phone);

      if (
        !worker ||
        !worker.passwordSalt ||
        !worker.passwordHash
      ) {
        return send(res, 401, {
          error: 'मोबाइल नंबर या पासवर्ड गलत है।'
        });
      }

      const test = crypto.scryptSync(
        password,
        worker.passwordSalt,
        64
      );

      const expected = Buffer.from(
        worker.passwordHash,
        'hex'
      );

      if (
        test.length !== expected.length ||
        !crypto.timingSafeEqual(test, expected)
      ) {
        return send(res, 401, {
          error: 'मोबाइल नंबर या पासवर्ड गलत है।'
        });
      }

      const token = crypto.randomBytes(32).toString('hex');

      sessions.set(token, {
        wid: worker.id,
        expires: Date.now() + 12 * 60 * 60 * 1000
      });

      return send(res, 200, {
        token,
        worker: {
          id: worker.id,
          name: worker.name
        }
      });
    }

    // Worker: own summary
    if (p === '/api/worker/summary' && req.method === 'GET') {
      const session = sessions.get(auth(req));

      if (!session || session.expires < Date.now()) {
        return send(res, 401, {
          error: 'Session expired'
        });
      }

      const worker = db.workers.find(
        item =>
          item.id === session.wid &&
          item.active !== false
      );

      if (!worker) {
        return send(res, 404, {
          error: 'Worker not found'
        });
      }

      return send(res, 200, summary(worker));
    }

    // Serve app pages
    if (req.method === 'GET') {
      const file = p === '/'
        ? 'Gautam_Labour_Manager.html'
        : path.basename(p);

      if (
        ![
          'Gautam_Labour_Manager.html',
          'accounts.html'
        ].includes(file)
      ) {
        return send(res, 404, {
          error: 'Not found'
        });
      }

      const filePath = path.join(__dirname, file);

      if (!fs.existsSync(filePath)) {
        return send(res, 404, {
          error: 'HTML file missing'
        });
      }

      res.writeHead(200, {
        'Content-Type': mime[path.extname(filePath)],
        'Cache-Control': 'no-store'
      });

      return fs.createReadStream(filePath).pipe(res);
    }

    return send(res, 404, {
      error: 'Not found'
    });

  } catch (error) {
    console.error(error);

    return send(res, 500, {
      error: 'Server error'
    });
  }
});

async function startServer() {
  try {
    await initDatabase();

    server.listen(PORT, '0.0.0.0', () => {
      console.log(
        `Gautam Labour Manager running on port ${PORT}`
      );
    });

  } catch (error) {
    console.error('Database startup failed:', error);
    process.exit(1);
  }
}

startServer();
