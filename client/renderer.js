const ws = new WebSocket('ws://localhost:8080');

const state = {
  me: null,
  friends: [],
  selectedFriendId: null,
  messageCache: []
};

const loginScreen = document.getElementById('login-screen');
const chatScreen = document.getElementById('chat-screen');
const loginForm = document.getElementById('login-form');
const loginError = document.getElementById('login-error');

const friendsEl = document.getElementById('friends');
const chatTitle = document.getElementById('chat-title');
const messagesEl = document.getElementById('messages');
const messageForm = document.getElementById('message-form');
const messageInput = document.getElementById('message-input');

loginForm.addEventListener('submit', (event) => {
  event.preventDefault();

  const username = document.getElementById('username').value.trim();
  const password = document.getElementById('password').value.trim();

  ws.send(JSON.stringify({ type: 'login', username, password }));
});

messageForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!state.selectedFriendId) return;

  const content = messageInput.value.trim();
  if (!content) return;

  ws.send(
    JSON.stringify({
      type: 'send_message',
      toUserId: state.selectedFriendId,
      content
    })
  );

  messageInput.value = '';
});

ws.addEventListener('open', () => {
  loginError.textContent = '';
});

ws.addEventListener('message', (event) => {
  const payload = JSON.parse(event.data);

  if (payload.type === 'login_success') {
    state.me = payload.user;
    loginScreen.classList.add('hidden');
    chatScreen.classList.remove('hidden');
    ws.send(JSON.stringify({ type: 'load_friends' }));
    return;
  }

  if (payload.type === 'login_error') {
    loginError.textContent = payload.message;
    return;
  }

  if (payload.type === 'friends') {
    state.friends = payload.friends;
    renderFriends();
    return;
  }

  if (payload.type === 'history') {
    state.messageCache = payload.messages;
    renderMessages();
    return;
  }

  if (payload.type === 'new_message') {
    const msg = payload.message;
    const isCurrentRoom =
      state.selectedFriendId &&
      (msg.sender_id === state.selectedFriendId || msg.receiver_id === state.selectedFriendId);

    if (isCurrentRoom) {
      state.messageCache.push(msg);
      renderMessages();

      if (msg.sender_id === state.selectedFriendId) {
        ws.send(JSON.stringify({ type: 'load_history', friendId: state.selectedFriendId }));
      }
    }
    return;
  }

  if (payload.type === 'read_receipt') {
    const idSet = new Set(payload.messageIds);
    state.messageCache = state.messageCache.map((m) =>
      idSet.has(m.id)
        ? {
            ...m,
            read: 1
          }
        : m
    );
    renderMessages();
  }
});

function renderFriends() {
  friendsEl.innerHTML = '';

  state.friends.forEach((friend) => {
    const li = document.createElement('li');
    li.textContent = `${friend.display_name} (@${friend.username})`;

    if (friend.id === state.selectedFriendId) {
      li.classList.add('active');
    }

    li.addEventListener('click', () => {
      state.selectedFriendId = friend.id;
      chatTitle.textContent = `${friend.display_name} 님과의 대화`;
      ws.send(JSON.stringify({ type: 'load_history', friendId: friend.id }));
      renderFriends();
    });

    friendsEl.appendChild(li);
  });
}

function renderMessages() {
  messagesEl.innerHTML = '';

  state.messageCache.forEach((message) => {
    const row = document.createElement('div');
    const mine = message.sender_id === state.me.id;

    row.className = `message-row ${mine ? 'me' : 'friend'}`;

    const bubble = document.createElement('div');
    bubble.className = 'bubble';

    const content = document.createElement('div');
    content.textContent = message.content;

    const meta = document.createElement('div');
    meta.className = 'meta';

    const time = document.createElement('span');
    time.textContent = new Date(message.created_at).toLocaleTimeString('ko-KR', {
      hour: '2-digit',
      minute: '2-digit'
    });

    meta.appendChild(time);

    if (mine) {
      const read = document.createElement('span');
      read.textContent = message.read ? '✔' : '';
      meta.appendChild(read);
    }

    bubble.appendChild(content);
    bubble.appendChild(meta);
    row.appendChild(bubble);

    messagesEl.appendChild(row);
  });

  messagesEl.scrollTop = messagesEl.scrollHeight;
}
