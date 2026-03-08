const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');
const FILES = {
  users: path.join(DATA_DIR, 'users.json'),
  tweets: path.join(DATA_DIR, 'tweets.json'),
  messages: path.join(DATA_DIR, 'messages.json'),
  follows: path.join(DATA_DIR, 'follows.json'),
};

function load(file) {
  if (!fs.existsSync(file)) return [];
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; }
}
function save(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

const db = {
  // USERS
  getUsers: () => load(FILES.users),
  saveUsers: (u) => save(FILES.users, u),
  findUser: (username) => load(FILES.users).find(u => u.username.toLowerCase() === username.toLowerCase()),
  findUserById: (id) => load(FILES.users).find(u => u.id === id),
  createUser: (user) => {
    const users = load(FILES.users);
    users.push(user);
    save(FILES.users, users);
    return user;
  },
  updateUser: (id, updates) => {
    const users = load(FILES.users);
    const idx = users.findIndex(u => u.id === id);
    if (idx === -1) return null;
    users[idx] = { ...users[idx], ...updates };
    save(FILES.users, users);
    return users[idx];
  },
  deleteUser: (id) => {
    const users = load(FILES.users).filter(u => u.id !== id);
    save(FILES.users, users);
  },

  // TWEETS
  getTweets: () => load(FILES.tweets),
  saveTweets: (t) => save(FILES.tweets, t),
  createTweet: (tweet) => {
    const tweets = load(FILES.tweets);
    tweets.unshift(tweet);
    save(FILES.tweets, tweets);
    return tweet;
  },
  deleteTweet: (id) => {
    const tweets = load(FILES.tweets).filter(t => t.id !== id);
    save(FILES.tweets, tweets);
  },
  updateTweet: (id, updates) => {
    const tweets = load(FILES.tweets);
    const idx = tweets.findIndex(t => t.id === id);
    if (idx === -1) return null;
    tweets[idx] = { ...tweets[idx], ...updates };
    save(FILES.tweets, tweets);
    return tweets[idx];
  },

  // MESSAGES
  getMessages: () => load(FILES.messages),
  createMessage: (msg) => {
    const msgs = load(FILES.messages);
    msgs.push(msg);
    save(FILES.messages, msgs);
    return msg;
  },
  getConversation: (u1, u2) => {
    return load(FILES.messages).filter(m =>
      (m.from === u1 && m.to === u2) || (m.from === u2 && m.to === u1)
    );
  },

  // FOLLOWS
  getFollows: () => load(FILES.follows),
  follow: (followerId, followingId) => {
    const follows = load(FILES.follows);
    const exists = follows.find(f => f.follower === followerId && f.following === followingId);
    if (!exists) {
      follows.push({ follower: followerId, following: followingId });
      save(FILES.follows, follows);
    }
  },
  unfollow: (followerId, followingId) => {
    const follows = load(FILES.follows).filter(f => !(f.follower === followerId && f.following === followingId));
    save(FILES.follows, follows);
  },
  isFollowing: (followerId, followingId) => {
    return load(FILES.follows).some(f => f.follower === followerId && f.following === followingId);
  },
  getFollowers: (userId) => load(FILES.follows).filter(f => f.following === userId).map(f => f.follower),
  getFollowing: (userId) => load(FILES.follows).filter(f => f.follower === userId).map(f => f.following),
};

module.exports = db;
