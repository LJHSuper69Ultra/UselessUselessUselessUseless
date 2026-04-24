const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const { WebSocketServer } = require('ws');

const PORT = 8080;
const dbPath = path.join(__dirname, 'chat.db');
const db = new sqlite3.Database(dbPath);

const clientsByUserId = new Map();

function run(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function onRun(err) {
      if (err) return reject(err);
      resolve(this);
    });
  });
}

function all(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) return reject(err);
      resolve(rows);
    });
  });
}

function get(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) return reject(err);
      resolve(row);
    });
  });
}

async function initDb() {
  await run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      display_name TEXT NOT NULL
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sender_id INTEGER NOT NULL,
      receiver_id INTEGER NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      read INTEGER DEFAULT 0,
      FOREIGN KEY(sender_id) REFERENCES users(id),
      FOREIGN KEY(receiver_id) REFERENCES users(id)
    )
  `);

  const defaultUsers = [
    ['alice', '1234', 'Alice'],
    ['bob', '1234', 'Bob'],
    ['charlie', '1234', 'Charlie']
  ];

  for (const [username, password, displayName] of defaultUsers) {
    await run(
      `INSERT OR IGNORE INTO users (username, password, display_name) VALUES (?, ?, ?)`,
      [username, password, displayName]
    );
  }
}

function safeSend(ws, payload) {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

async function sendFriends(ws, userId) {
  const friends = await all(
    `SELECT id, username, display_name FROM users WHERE id != ? ORDER BY display_name ASC`,
    [userId]
  );
  safeSend(ws, { type: 'friends', friends });
}

async function sendHistory(ws, userId, friendId) {
  const rows = await all(
    `
    SELECT id, sender_id, receiver_id, content, created_at, read
    FROM messages
    WHERE (sender_id = ? AND receiver_id = ?)
       OR (sender_id = ? AND receiver_id = ?)
    ORDER BY id ASC
    `,
    [userId, friendId, friendId, userId]
  );

  safeSend(ws, {
    type: 'history',
    friendId,
    messages: rows
  });

  await markAsRead(userId, friendId);
}

async function markAsRead(readerId, senderId) {
  const unreadRows = await all(
    `SELECT id FROM messages WHERE sender_id = ? AND receiver_id = ? AND read = 0`,
    [senderId, readerId]
  );

  if (!unreadRows.length) return;

  const ids = unreadRows.map((r) => r.id);
  const placeholders = ids.map(() => '?').join(',');
  await run(`UPDATE messages SET read = 1 WHERE id IN (${placeholders})`, ids);

  const senderSocket = clientsByUserId.get(senderId);
  if (senderSocket) {
    safeSend(senderSocket, {
      type: 'read_receipt',
      readerId,
      messageIds: ids
    });
  }
}

async function handleMessage(ws, data) {
  switch (data.type) {
    case 'login': {
      const user = await get(
        `SELECT id, username, display_name FROM users WHERE username = ? AND password = ?`,
        [data.username, data.password]
      );

      if (!user) {
        safeSend(ws, { type: 'login_error', message: '아이디 또는 비밀번호가 올바르지 않습니다.' });
        return;
      }

      ws.userId = user.id;
      clientsByUserId.set(user.id, ws);

      safeSend(ws, { type: 'login_success', user });
      await sendFriends(ws, user.id);
      break;
    }

    case 'load_friends': {
      if (!ws.userId) return;
      await sendFriends(ws, ws.userId);
      break;
    }

    case 'load_history': {
      if (!ws.userId) return;
      await sendHistory(ws, ws.userId, data.friendId);
      break;
    }

    case 'send_message': {
      if (!ws.userId) return;

      const now = new Date().toISOString();
      const result = await run(
        `
        INSERT INTO messages (sender_id, receiver_id, content, created_at, read)
        VALUES (?, ?, ?, ?, 0)
        `,
        [ws.userId, data.toUserId, data.content, now]
      );

      const msg = {
        id: result.lastID,
        sender_id: ws.userId,
        receiver_id: data.toUserId,
        content: data.content,
        created_at: now,
        read: 0
      };

      safeSend(ws, { type: 'new_message', message: msg });

      const receiverSocket = clientsByUserId.get(data.toUserId);
      if (receiverSocket) {
        safeSend(receiverSocket, { type: 'new_message', message: msg });
      }
      break;
    }

    default:
      break;
  }
}

async function start() {
  await initDb();

  const wss = new WebSocketServer({ port: PORT });
  console.log(`WebSocket server running at ws://localhost:${PORT}`);

  wss.on('connection', (ws) => {
    safeSend(ws, {
      type: 'welcome',
      message: '연결되었습니다. 로그인 해주세요.'
    });

    ws.on('message', async (raw) => {
      try {
        const data = JSON.parse(raw.toString());
        await handleMessage(ws, data);
      } catch (error) {
        safeSend(ws, { type: 'error', message: '요청 처리 중 오류가 발생했습니다.' });
      }
    });

    ws.on('close', () => {
      if (ws.userId) {
        clientsByUserId.delete(ws.userId);
      }
    });
  });
}

start().catch((err) => {
  console.error('Server boot failed:', err);
  process.exit(1);
});
