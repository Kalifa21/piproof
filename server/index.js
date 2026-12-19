require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const axios = require('axios');
const crypto = require('crypto');

const app = express();

// 1. Strict CORS configuration
const allowedOrigins = [
  'http://localhost:3000',
  'https://sandbox.minepi.com',
  process.env.CLIENT_URL
].filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      if (
        allowedOrigins.includes(origin) ||
        origin.endsWith('.minepi.com') ||
        origin.endsWith('.pinet.com')
      ) {
        return callback(null, true);
      }
      return callback(new Error('Not allowed by CORS'));
    }
  })
);

app.use(express.json());

// 2. MongoDB connection
const PORT = process.env.PORT || 5000;
const MONGO_URI = process.env.MONGO_URI;

mongoose
  .connect(MONGO_URI)
  .then(() => console.log('MongoDB connected'))
  .catch((err) => console.error('MongoDB connection error:', err.message));

// 3. Schemas & Models
const userSchema = new mongoose.Schema(
  {
    pi_uid: { type: String, required: true, unique: true },
    username: { type: String, required: true }
  },
  { timestamps: true }
);
const User = mongoose.model('User', userSchema);

const eventSchema = new mongoose.Schema(
  {
    host_uid: { type: String, required: true },
    host_username: { type: String, required: true },
    title: { type: String, required: true },
    slug: { type: String, required: true, unique: true },
    description: { type: String, default: '' },
    location: { type: String, default: '' },
    start_time: { type: String, default: '' },
    banner_url: { type: String, default: 'preset:purple' },
    ticket_type: {
      type: String,
      enum: ['free', 'paid', 'deposit'],
      default: 'free'
    },
    price_pi: { type: Number, default: 0 },
    max_capacity: { type: Number, required: true },
    tickets_claimed: { type: Number, default: 0 }
  },
  { timestamps: true }
);
const Event = mongoose.model('Event', eventSchema);

const ticketSchema = new mongoose.Schema(
  {
    event_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
    attendee_uid: { type: String, required: true },
    attendee_username: { type: String, required: true },
    qr_secret: { type: String, required: true, unique: true },
    status: {
      type: String,
      enum: ['pending_payment', 'issued', 'checked_in'],
      default: 'issued'
    },
    payment_id: { type: String, default: null },
    txid: { type: String, default: null },
    checked_in_at: { type: Date, default: null }
  },
  { timestamps: true }
);

ticketSchema.index({ event_id: 1, attendee_uid: 1 }, { unique: true });
const Ticket = mongoose.model('Ticket', ticketSchema);

// 4. Helpers & Lightweight Signed Session Token (Zero Extra Packages)
const TOKEN_SECRET =
  process.env.AUTH_SECRET || process.env.PI_API_KEY || 'piproof-fallback-secret-change-me';

const ALLOWED_PRESETS = new Set([
  'preset:purple',
  'preset:gold',
  'preset:dark',
  'preset:grid'
]);

function sanitizeBannerUrl(val) {
  if (!val || typeof val !== 'string') return 'preset:purple';
  const trimmed = val.trim();
  if (ALLOWED_PRESETS.has(trimmed)) return trimmed;
  if (/^https:\/\/[^\s"'<>]+$/i.test(trimmed) && trimmed.length <= 2048) {
    return trimmed;
  }
  return 'preset:purple';
}

function makeSlug(title) {
  const base = (title || 'event')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const suffix = crypto.randomBytes(2).toString('hex');
  return `${base || 'event'}-${suffix}`;
}

function signToken(user) {
  const payload = Buffer.from(
    JSON.stringify({
      pi_uid: user.pi_uid,
      username: user.username,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  if (!data.exp || Date.now() > data.exp) return null;
  return data;
}

function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  const decoded = verifyToken(token);
  if (!decoded) {
    return res.status(401).json({
      success: false,
      error: 'Session expired or missing. Please sign in with Pi again.'
    });
  }
  req.authUser = decoded;
  next();
}

// 5. Routes

// Health check route (great for UptimeRobot & Render root URL)
app.get('/', (req, res) => {
  res.json({
    status: 'ok',
    service: 'PiProof API',
    timestamp: new Date().toISOString()
  });
});

// Verify Pi accessToken, upsert user & issue signed session token
app.post('/api/auth/verify', async (req, res) => {
  try {
    const { accessToken } = req.body;
    if (!accessToken) {
      return res.status(400).json({ success: false, error: 'Missing accessToken' });
    }

    const piRes = await axios.get('https://api.minepi.com/v2/me', {
      headers: { Authorization: `Bearer ${accessToken}` }
    });

    const { uid, username } = piRes.data;
    const user = await User.findOneAndUpdate(
      { pi_uid: uid },
      { pi_uid: uid, username },
      { upsert: true, new: true }
    );

    const token = signToken(user);
    res.json({ success: true, user, token });
  } catch (err) {
    res.status(401).json({
      success: false,
      error: err.response?.data?.error || err.message || 'Pi auth verification failed'
    });
  }
});

// List events (public)
app.get('/api/events', async (req, res) => {
  try {
    const events = await Event.find().sort({ createdAt: -1 });
    res.json({ success: true, events });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Create event (authenticated)
app.post('/api/events', requireAuth, async (req, res) => {
  try {
    const {
      title,
      description,
      location,
      start_time,
      banner_url,
      ticket_type,
      price_pi,
      max_capacity
    } = req.body;

    if (!title || !max_capacity) {
      return res.status(400).json({ success: false, error: 'Missing required event fields.' });
    }

    const event = await Event.create({
      host_uid: req.authUser.pi_uid,
      host_username: req.authUser.username,
      title,
      slug: makeSlug(title),
      description: description || '',
      location: location || '',
      start_time: start_time || '',
      banner_url: sanitizeBannerUrl(banner_url),
      ticket_type: ticket_type || 'free',
      price_pi: ticket_type === 'free' ? 0 : Number(price_pi || 0),
      max_capacity: Number(max_capacity),
      tickets_claimed: 0
    });

    res.json({ success: true, event });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Atomic free pass claim (1 human = 1 pass + capacity safe)
app.post('/api/tickets/claim-free', async (req, res) => {
  try {
    const { event_id, attendee_uid, attendee_username } = req.body;
    if (!event_id || !attendee_uid) {
      return res.status(400).json({ success: false, error: 'Missing event or Pioneer UID.' });
    }

    const existing = await Ticket.findOne({ event_id, attendee_uid });
    if (existing) {
      return res.status(400).json({ success: false, error: 'You already claimed a pass for this event.' });
    }

    const updatedEvent = await Event.findOneAndUpdate(
      {
        _id: event_id,
        ticket_type: 'free',
        $expr: { $lt: ['$tickets_claimed', '$max_capacity'] }
      },
      { $inc: { tickets_claimed: 1 } },
      { new: true }
    );

    if (!updatedEvent) {
      return res.status(400).json({ success: false, error: 'Event is full, unavailable, or not a free drop.' });
    }

    try {
      const qr_secret = crypto.randomBytes(16).toString('hex');
      const ticket = await Ticket.create({
        event_id,
        attendee_uid,
        attendee_username,
        qr_secret,
        status: 'issued'
      });
      return res.json({ success: true, ticket });
    } catch (createErr) {
      await Event.findByIdAndUpdate(event_id, { $inc: { tickets_claimed: -1 } });
      if (createErr.code === 11000) {
        return res.status(400).json({ success: false, error: 'You already claimed a pass for this event.' });
      }
      throw createErr;
    }
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Approve Pi payment on server
app.post('/api/payments/approve', async (req, res) => {
  try {
    const { paymentId, event_id, attendee_uid, attendee_username } = req.body;
    if (!paymentId) {
      return res.status(400).json({ success: false, error: 'Missing paymentId' });
    }

    const existingTicket = await Ticket.findOne({ event_id, attendee_uid });
    if (existingTicket && existingTicket.status === 'issued') {
      return res.status(400).json({ success: false, error: 'You already hold a pass for this event.' });
    }

    await axios.post(
      `https://api.minepi.com/v2/payments/${paymentId}/approve`,
      {},
      { headers: { Authorization: `Key ${process.env.PI_API_KEY}` } }
    );

    if (!existingTicket) {
      await Ticket.create({
        event_id,
        attendee_uid,
        attendee_username,
        qr_secret: crypto.randomBytes(16).toString('hex'),
        status: 'pending_payment',
        payment_id: paymentId
      });
    } else {
      existingTicket.payment_id = paymentId;
      await existingTicket.save();
    }

    res.json({ success: true, approved: true });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: err.response?.data?.error || err.message || 'Payment approval failed'
    });
  }
});

// Complete Pi payment & issue pass (idempotent capacity increment)
app.post('/api/payments/complete', async (req, res) => {
  try {
    const { paymentId, txid } = req.body;
    if (!paymentId || !txid) {
      return res.status(400).json({ success: false, error: 'Missing paymentId or txid' });
    }

    await axios.post(
      `https://api.minepi.com/v2/payments/${paymentId}/complete`,
      { txid },
      { headers: { Authorization: `Key ${process.env.PI_API_KEY}` } }
    );

    const ticket = await Ticket.findOneAndUpdate(
      { payment_id: paymentId, status: 'pending_payment' },
      { status: 'issued', txid },
      { new: true }
    );

    if (ticket) {
      await Event.findByIdAndUpdate(ticket.event_id, { $inc: { tickets_claimed: 1 } });
    }

    res.json({ success: true, ticket });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: err.response?.data?.error || err.message || 'Payment completion failed'
    });
  }
});

// Get passes for a Pioneer
app.get('/api/tickets/my/:piUid', async (req, res) => {
  try {
    const tickets = await Ticket.find({
      attendee_uid: req.params.piUid,
      status: { $ne: 'pending_payment' }
    })
      .populate('event_id')
      .sort({ createdAt: -1 });

    res.json({ success: true, tickets });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Check in a pass at the door (authenticated host only)
app.post('/api/tickets/checkin', requireAuth, async (req, res) => {
  try {
    const { qr_secret } = req.body;
    if (!qr_secret) {
      return res.status(400).json({ success: false, error: 'Pass code is required.' });
    }

    const ticket = await Ticket.findOne({ qr_secret });
    if (!ticket) {
      return res.status(404).json({ success: false, error: 'Invalid pass code — ticket not found.' });
    }

    const event = await Event.findById(ticket.event_id);
    if (event && event.host_uid !== req.authUser.pi_uid) {
      return res.status(403).json({
        success: false,
        error: 'Only the event host can check guests in for this event.'
      });
    }

    if (ticket.status === 'checked_in') {
      return res.status(400).json({
        success: false,
        error: `Pass already used by @${ticket.attendee_username}!`
      });
    }

    if (ticket.status !== 'issued') {
      return res.status(400).json({ success: false, error: 'Pass is not active yet.' });
    }

    ticket.status = 'checked_in';
    ticket.checked_in_at = new Date();
    await ticket.save();

    res.json({
      success: true,
      attendee: ticket.attendee_username,
      ticket_type: event?.ticket_type || 'free'
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Host attendee roster & deposit/no-show tracking (authenticated host only)
app.get('/api/events/:eventId/attendees', requireAuth, async (req, res) => {
  try {
    const { eventId } = req.params;

    const event = await Event.findById(eventId);
    if (!event) {
      return res.status(404).json({ success: false, error: 'Event not found' });
    }
    if (event.host_uid !== req.authUser.pi_uid) {
      return res.status(403).json({
        success: false,
        error: 'Only the event host can view the attendee roster.'
      });
    }

    const tickets = await Ticket.find({
      event_id: eventId,
      status: { $ne: 'pending_payment' }
    }).sort({ createdAt: -1 });

    const checkedInCount = tickets.filter((t) => t.status === 'checked_in').length;

    res.json({
      success: true,
      event,
      stats: {
        total_claimed: tickets.length,
        checked_in: checkedInCount,
        pending_or_noshow: tickets.length - checkedInCount
      },
      attendees: tickets.map((t) => ({
        _id: t._id,
        attendee_username: t.attendee_username,
        attendee_uid: t.attendee_uid,
        status: t.status,
        checked_in_at: t.checked_in_at || null,
        txid: t.txid || null,
        createdAt: t.createdAt
      }))
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Delete an event and its tickets (authenticated host only)
app.delete('/api/events/:eventId', requireAuth, async (req, res) => {
  try {
    const { eventId } = req.params;

    const event = await Event.findById(eventId);
    if (!event) {
      return res.status(404).json({ success: false, error: 'Event not found.' });
    }

    if (event.host_uid !== req.authUser.pi_uid) {
      return res.status(403).json({
        success: false,
        error: 'Only the event host can delete this event.'
      });
    }

    await Ticket.deleteMany({ event_id: eventId });
    await Event.findByIdAndDelete(eventId);

    res.json({ success: true, deletedEventId: eventId });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Edit an existing event (authenticated host only)
app.put('/api/events/:eventId', requireAuth, async (req, res) => {
  try {
    const { eventId } = req.params;
    const { title, description, location, start_time, banner_url, max_capacity } = req.body;

    const event = await Event.findById(eventId);
    if (!event) {
      return res.status(404).json({ success: false, error: 'Event not found.' });
    }

    if (event.host_uid !== req.authUser.pi_uid) {
      return res.status(403).json({
        success: false,
        error: 'Only the event host can edit this event.'
      });
    }

    const newCapacity = max_capacity !== undefined ? Number(max_capacity) : event.max_capacity;
    if (newCapacity < event.tickets_claimed) {
      return res.status(400).json({
        success: false,
        error: `Capacity cannot be lower than already claimed passes (${event.tickets_claimed}).`
      });
    }

    event.title = title?.trim() || event.title;
    event.description = description !== undefined ? description : event.description;
    event.location = location !== undefined ? location : event.location;
    event.start_time = start_time !== undefined ? start_time : event.start_time;
    if (banner_url !== undefined) {
      event.banner_url = sanitizeBannerUrl(banner_url);
    }
    event.max_capacity = newCapacity;

    await event.save();
    res.json({ success: true, event });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Manual check-in from Host Roster by ticket ID (authenticated host only)
app.post('/api/tickets/checkin-manual', requireAuth, async (req, res) => {
  try {
    const { ticket_id } = req.body;
    if (!ticket_id) {
      return res.status(400).json({ success: false, error: 'Missing ticket_id.' });
    }

    const ticket = await Ticket.findById(ticket_id);
    if (!ticket) {
      return res.status(404).json({ success: false, error: 'Ticket not found.' });
    }

    const event = await Event.findById(ticket.event_id);
    if (!event || event.host_uid !== req.authUser.pi_uid) {
      return res.status(403).json({
        success: false,
        error: 'Only the event host can check in guests for this event.'
      });
    }

    if (ticket.status === 'checked_in') {
      return res.status(400).json({
        success: false,
        error: `Pass already used by @${ticket.attendee_username}!`
      });
    }

    if (ticket.status !== 'issued') {
      return res.status(400).json({ success: false, error: 'Pass is not active yet.' });
    }

    ticket.status = 'checked_in';
    ticket.checked_in_at = new Date();
    await ticket.save();

    res.json({
      success: true,
      attendee: ticket.attendee_username,
      ticket_type: event.ticket_type || 'free'
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`PiProof Server running on port ${PORT}`);
});