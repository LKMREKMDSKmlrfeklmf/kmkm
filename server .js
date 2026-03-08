const express = require('express');
const session = require('express-session');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const db = require('./db');

const app = express();
const PORT = 3000;
const ADMIN_PASSWORD = 'admin@perfectly2025';

// Ensure data and uploads dirs exist
['data', 'public/uploads'].forEach(dir => {
  const full = path.join(__dirname, dir);
  if (!fs.existsSync(full)) fs.mkdirSync(full, { recursive: true });
});

// Multer for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, path.join(__dirname, 'public/uploads')),
  filename: (req, file, cb) => cb(null, uuidv4() + path.extname(file.originalname))
});
const upload = multer({ storage, limits: { fileSize: 5 * 1024 * 1024 } });

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(session({
  secret: 'perfectly_secret_2025',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 7 * 24 * 60 * 60 * 1000 }
}));

// Middleware to get current user
app.use((req, res, next) => {
  if (req.session.userId) {
    req.user = db.findUserById(req.session.userId);
  }
  next();
});

// ==================== AUTH ====================
app.post('/api/login', (req, res) => {
  const { username, password } = req.body;
  const user = db.findUser(username);
  if (!user || user.password !== password) {
    return res.json({ success: false, error: 'اسم المستخدم أو كلمة المرور خاطئة' });
  }
  req.session.userId = user.id;
  res.json({ success: true, user: sanitizeUser(user) });
});

app.post('/api/logout', (req, res) => {
  req.session.destroy();
  res.json({ success: true });
});

app.get('/api/me', (req, res) => {
  if (!req.user) return res.json({ user: null });
  res.json({ user: sanitizeUser(req.user) });
});

// ==================== USERS ====================
app.get('/api/users/:username', (req, res) => {
  const user = db.findUser(req.params.username);
  if (!user) return res.json({ error: 'مستخدم غير موجود' });
  const followers = db.getFollowers(user.id);
  const following = db.getFollowing(user.id);
  const tweets = db.getTweets().filter(t => t.userId === user.id && !t.isRetweet || t.retweetedBy === user.id);
  const isFollowing = req.user ? db.isFollowing(req.user.id, user.id) : false;
  res.json({
    user: sanitizeUser(user),
    followersCount: followers.length,
    followingCount: following.length,
    tweetsCount: tweets.length,
    isFollowing
  });
});

app.post('/api/users/:username/follow', requireAuth, (req, res) => {
  const target = db.findUser(req.params.username);
  if (!target || target.id === req.user.id) return res.json({ error: 'خطأ' });
  db.follow(req.user.id, target.id);
  res.json({ success: true, following: true });
});

app.post('/api/users/:username/unfollow', requireAuth, (req, res) => {
  const target = db.findUser(req.params.username);
  if (!target) return res.json({ error: 'خطأ' });
  db.unfollow(req.user.id, target.id);
  res.json({ success: true, following: false });
});

app.put('/api/profile', requireAuth, upload.fields([
  { name: 'avatar', maxCount: 1 },
  { name: 'banner', maxCount: 1 }
]), (req, res) => {
  const updates = {};
  if (req.body.displayName) updates.displayName = req.body.displayName;
  if (req.body.bio) updates.bio = req.body.bio;
  if (req.files?.avatar) updates.avatar = '/uploads/' + req.files.avatar[0].filename;
  if (req.files?.banner) updates.banner = '/uploads/' + req.files.banner[0].filename;
  const updated = db.updateUser(req.user.id, updates);
  res.json({ success: true, user: sanitizeUser(updated) });
});

// ==================== TWEETS ====================
app.get('/api/feed', requireAuth, (req, res) => {
  const following = db.getFollowing(req.user.id);
  following.push(req.user.id);
  const allTweets = db.getTweets()
    .filter(t => following.includes(t.userId))
    .map(t => enrichTweet(t, req.user));
  res.json({ tweets: allTweets });
});

app.get('/api/tweets', (req, res) => {
  const tweets = db.getTweets().map(t => enrichTweet(t, req.user));
  res.json({ tweets });
});

app.get('/api/users/:username/tweets', (req, res) => {
  const user = db.findUser(req.params.username);
  if (!user) return res.json({ tweets: [] });
  const tweets = db.getTweets()
    .filter(t => t.userId === user.id || t.retweetedBy === user.id)
    .map(t => enrichTweet(t, req.user));
  res.json({ tweets });
});

app.post('/api/tweets', requireAuth, upload.single('image'), (req, res) => {
  const { content, replyTo } = req.body;
  if (!content && !req.file) return res.json({ error: 'المحتوى مطلوب' });
  const tweet = {
    id: uuidv4(),
    userId: req.user.id,
    content: content || '',
    image: req.file ? '/uploads/' + req.file.filename : null,
    likes: [],
    retweets: [],
    replies: [],
    replyTo: replyTo || null,
    hashtags: extractHashtags(content || ''),
    createdAt: new Date().toISOString()
  };
  db.createTweet(tweet);
  res.json({ success: true, tweet: enrichTweet(tweet, req.user) });
});

app.post('/api/tweets/:id/like', requireAuth, (req, res) => {
  const tweets = db.getTweets();
  const tweet = tweets.find(t => t.id === req.params.id);
  if (!tweet) return res.json({ error: 'تغريدة غير موجودة' });
  const liked = tweet.likes.includes(req.user.id);
  if (liked) tweet.likes = tweet.likes.filter(id => id !== req.user.id);
  else tweet.likes.push(req.user.id);
  db.saveTweets(tweets);
  res.json({ success: true, liked: !liked, likesCount: tweet.likes.length });
});

app.post('/api/tweets/:id/retweet', requireAuth, (req, res) => {
  const original = db.getTweets().find(t => t.id === req.params.id);
  if (!original) return res.json({ error: 'تغريدة غير موجودة' });
  const alreadyRetweeted = db.getTweets().find(t => t.originalId === original.id && t.retweetedBy === req.user.id);
  if (alreadyRetweeted) {
    db.deleteTweet(alreadyRetweeted.id);
    const tweets = db.getTweets();
    const orig = tweets.find(t => t.id === original.id);
    if (orig) { orig.retweets = orig.retweets.filter(id => id !== req.user.id); db.saveTweets(tweets); }
    return res.json({ success: true, retweeted: false });
  }
  const retweet = {
    id: uuidv4(),
    userId: original.userId,
    content: original.content,
    image: original.image,
    likes: [],
    retweets: [],
    replies: [],
    replyTo: null,
    hashtags: original.hashtags,
    isRetweet: true,
    originalId: original.id,
    retweetedBy: req.user.id,
    createdAt: new Date().toISOString()
  };
  db.createTweet(retweet);
  const tweets = db.getTweets();
  const orig = tweets.find(t => t.id === original.id);
  if (orig && !orig.retweets.includes(req.user.id)) { orig.retweets.push(req.user.id); db.saveTweets(tweets); }
  res.json({ success: true, retweeted: true });
});

app.delete('/api/tweets/:id', requireAuth, (req, res) => {
  const tweet = db.getTweets().find(t => t.id === req.params.id);
  if (!tweet || tweet.userId !== req.user.id) return res.json({ error: 'غير مصرح' });
  db.deleteTweet(req.params.id);
  res.json({ success: true });
});

// ==================== MESSAGES ====================
app.get('/api/messages/:username', requireAuth, (req, res) => {
  const other = db.findUser(req.params.username);
  if (!other) return res.json({ messages: [] });
  const msgs = db.getConversation(req.user.id, other.id);
  res.json({ messages: msgs });
});

app.post('/api/messages/:username', requireAuth, (req, res) => {
  const other = db.findUser(req.params.username);
  if (!other) return res.json({ error: 'مستخدم غير موجود' });
  const msg = {
    id: uuidv4(),
    from: req.user.id,
    to: other.id,
    content: req.body.content,
    createdAt: new Date().toISOString()
  };
  db.createMessage(msg);
  res.json({ success: true, message: msg });
});

app.get('/api/conversations', requireAuth, (req, res) => {
  const allMsgs = db.getMessages();
  const userIds = new Set();
  allMsgs.forEach(m => {
    if (m.from === req.user.id) userIds.add(m.to);
    if (m.to === req.user.id) userIds.add(m.from);
  });
  const conversations = [...userIds].map(id => {
    const user = db.findUserById(id);
    const msgs = db.getConversation(req.user.id, id);
    const last = msgs[msgs.length - 1];
    return { user: sanitizeUser(user), lastMessage: last };
  });
  res.json({ conversations });
});

// ==================== SEARCH ====================
app.get('/api/search', (req, res) => {
  const q = (req.query.q || '').toLowerCase();
  if (!q) return res.json({ users: [], tweets: [] });
  const users = db.getUsers().filter(u =>
    u.username.toLowerCase().includes(q) || (u.displayName || '').toLowerCase().includes(q)
  ).map(sanitizeUser);
  const tweets = db.getTweets().filter(t =>
    t.content.toLowerCase().includes(q) || (t.hashtags || []).some(h => h.includes(q))
  ).map(t => enrichTweet(t, req.user));
  res.json({ users, tweets });
});

app.get('/api/hashtag/:tag', (req, res) => {
  const tag = req.params.tag.toLowerCase();
  const tweets = db.getTweets()
    .filter(t => (t.hashtags || []).some(h => h.toLowerCase() === tag))
    .map(t => enrichTweet(t, req.user));
  res.json({ tweets });
});

// ==================== ADMIN ====================
app.post('/api/admin/login', (req, res) => {
  if (req.body.password !== ADMIN_PASSWORD) return res.json({ success: false });
  req.session.isAdmin = true;
  res.json({ success: true });
});

app.get('/api/admin/users', requireAdmin, (req, res) => {
  res.json({ users: db.getUsers() });
});

app.delete('/api/admin/users/:id', requireAdmin, (req, res) => {
  db.deleteUser(req.params.id);
  res.json({ success: true });
});

app.delete('/api/admin/tweets/:id', requireAdmin, (req, res) => {
  db.deleteTweet(req.params.id);
  res.json({ success: true });
});

app.get('/api/admin/stats', requireAdmin, (req, res) => {
  res.json({
    usersCount: db.getUsers().length,
    tweetsCount: db.getTweets().length,
    messagesCount: db.getMessages().length,
    followsCount: db.getFollows().length
  });
});

// ==================== BOT REGISTRATION ====================
app.post('/api/bot/register', (req, res) => {
  const { username, password, displayName, discordId, botSecret } = req.body;
  if (botSecret !== 'BOT_SECRET_2025') return res.status(403).json({ error: 'غير مصرح' });
  if (!username || !password) return res.json({ success: false, error: 'البيانات ناقصة' });
  if (db.findUser(username)) return res.json({ success: false, error: 'اسم المستخدم مأخوذ' });
  const user = db.createUser({
    id: uuidv4(),
    username,
    password,
    displayName: displayName || username,
    bio: '',
    avatar: null,
    banner: null,
    discordId: discordId || null,
    createdAt: new Date().toISOString()
  });
  res.json({ success: true, user: sanitizeUser(user) });
});

// ==================== HELPERS ====================
function sanitizeUser(user) {
  if (!user) return null;
  const { password, ...safe } = user;
  return safe;
}

function enrichTweet(tweet, currentUser) {
  const author = db.findUserById(tweet.userId);
  const retweetedByUser = tweet.retweetedBy ? db.findUserById(tweet.retweetedBy) : null;
  return {
    ...tweet,
    author: sanitizeUser(author),
    retweetedByUser: sanitizeUser(retweetedByUser),
    isLiked: currentUser ? tweet.likes.includes(currentUser.id) : false,
    isRetweeted: currentUser ? db.getTweets().some(t => t.originalId === tweet.id && t.retweetedBy === currentUser.id) : false,
  };
}

function extractHashtags(text) {
  const matches = text.match(/#[\w\u0600-\u06FF]+/g);
  return matches ? matches.map(h => h.slice(1)) : [];
}

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'يجب تسجيل الدخول' });
  next();
}

function requireAdmin(req, res, next) {
  if (!req.session.isAdmin) return res.status(403).json({ error: 'غير مصرح' });
  next();
}

app.listen(PORT, () => console.log(`✨ Perfectly running on http://localhost:${PORT}`));
