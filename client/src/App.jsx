import { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import { QRCodeSVG } from 'qrcode.react';
import { Html5Qrcode } from 'html5-qrcode';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';
const SCANNER_ELEMENT_ID = 'piproof-qr-reader';
const IS_SANDBOX = import.meta.env.VITE_PI_SANDBOX !== 'false';

export default function App() {
  const [user, setUser] = useState(null);
  const [statusMsg, setStatusMsg] = useState('Ready on Pi Sandbox — sign in to claim passes or host an event.');
  const [events, setEvents] = useState([]);
  const [myTickets, setMyTickets] = useState([]);
  const [activeTab, setActiveTab] = useState('events');
  const [focusedSlug, setFocusedSlug] = useState(null);

  // Event discovery filters & sort
  const [typeFilter, setTypeFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState('newest');

  // Create event form state
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [location, setLocation] = useState('');
  const [startTime, setStartTime] = useState('');
  const [ticketType, setTicketType] = useState('free');
  const [pricePi, setPricePi] = useState(1);
  const [maxCapacity, setMaxCapacity] = useState(50);

  // Fullscreen mobile QR pass modal
  const [fullscreenPass, setFullscreenPass] = useState(null);

  // Host Dashboard roster state
  const [selectedHostEventId, setSelectedHostEventId] = useState(null);
  const [rosterData, setRosterData] = useState(null);
  const [loadingRoster, setLoadingRoster] = useState(false);

  // Door check-in & camera scanner state
  const [qrInput, setQrInput] = useState('');
  const [checkinResult, setCheckinResult] = useState(null);
  const [cameraActive, setCameraActive] = useState(false);

  const scannerRef = useRef(null);
  const lastScannedRef = useRef({ code: '', at: 0 });
  const piInitDoneRef = useRef(false);

  const ensurePiInitialized = () => {
    if (window.Pi && !piInitDoneRef.current) {
      try {
        window.Pi.init({ version: '2.0', sandbox: IS_SANDBOX });
        piInitDoneRef.current = true;
      } catch {
        piInitDoneRef.current = true;
      }
    }
    return Boolean(window.Pi);
  };

  const loadEvents = async () => {
    try {
      const res = await axios.get(`${API_URL}/events`);
      if (res.data.success) setEvents(res.data.events);
    } catch (err) {
      console.error('Failed to load events:', err.message);
    }
  };

  const loadMyTickets = async (piUid) => {
    if (!piUid) return;
    try {
      const res = await axios.get(`${API_URL}/tickets/my/${piUid}`);
      if (res.data.success) setMyTickets(res.data.tickets);
    } catch (err) {
      console.error('Failed to load tickets:', err.message);
    }
  };

  const loadHostRoster = async (eventId) => {
    if (!user?.pi_uid || !eventId) return;
    setSelectedHostEventId(eventId);
    setLoadingRoster(true);
    try {
      const res = await axios.get(`${API_URL}/events/${eventId}/attendees`, {
        params: { host_uid: user.pi_uid }
      });
      if (res.data.success) {
        setRosterData(res.data);
      }
    } catch (err) {
      setStatusMsg(err.response?.data?.error || 'Could not load guest roster.');
    } finally {
      setLoadingRoster(false);
    }
  };

  const stopCamera = async () => {
    const instance = scannerRef.current;
    scannerRef.current = null;
    if (instance) {
      try {
        if (instance.isScanning) {
          await instance.stop();
        }
        await instance.clear();
      } catch {
        // Ignore cleanup errors
      }
    }
    setCameraActive(false);
  };

  useEffect(() => {
    ensurePiInitialized();
    const params = new URLSearchParams(window.location.search);
    const slug = params.get('event');
    if (slug) setFocusedSlug(slug);
    loadEvents();

    const handleVisibility = () => {
      if (document.hidden) {
        stopCamera();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      stopCamera();
    };
  }, []);

  useEffect(() => {
    if (fullscreenPass) {
      document.body.style.overflow = 'hidden';
      if (cameraActive) stopCamera();
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [fullscreenPass, cameraActive]);

  useEffect(() => {
    if (activeTab !== 'checkin' && cameraActive) {
      stopCamera();
    }
  }, [activeTab, cameraActive]);

  useEffect(() => {
    if (user?.pi_uid) {
      loadMyTickets(user.pi_uid);
    }
  }, [user]);

  const onIncompletePaymentFound = (payment) => {
    setStatusMsg(`Heads up: unfinished payment (${payment.identifier}) needs attention.`);
  };

  const handlePiLogin = async () => {
    if (!ensurePiInitialized()) {
      setStatusMsg('Pi SDK not found here — open this link inside the Pi Sandbox/Browser.');
      return;
    }
    try {
      setStatusMsg('Waking up Pi authentication...');
      const auth = await window.Pi.authenticate(['username', 'payments'], onIncompletePaymentFound);
      const res = await axios.post(`${API_URL}/auth/verify`, {
        accessToken: auth.accessToken
      });
      if (res.data.success) {
        setUser(res.data.user);
        setStatusMsg(`Welcome in, @${res.data.user.username}! Your Pi identity is verified.`);
      }
    } catch (err) {
      setStatusMsg(`Couldn't complete Pi sign-in: ${err.message}`);
    }
  };

  const handleCreateEvent = async (e) => {
    e.preventDefault();
    if (!user) return setStatusMsg('Tap "Sign in with Pi" first so we know you’re the host.');
    try {
      const res = await axios.post(`${API_URL}/events`, {
        host_uid: user.pi_uid,
        host_username: user.username,
        title,
        description,
        location,
        start_time: startTime,
        ticket_type: ticketType,
        price_pi: ticketType === 'free' ? 0 : Number(pricePi),
        max_capacity: Number(maxCapacity)
      });
      if (res.data.success) {
        setTitle('');
        setDescription('');
        setLocation('');
        setStartTime('');
        setStatusMsg(`"${res.data.event.title}" is live! Grab your spot or share the invite link.`);
        setActiveTab('events');
        loadEvents();
      }
    } catch (err) {
      setStatusMsg(`Couldn't publish event: ${err.response?.data?.error || err.message}`);
    }
  };

  const handleClaimFree = async (ev) => {
    if (!user) return setStatusMsg('Sign in with Pi first — one verified Pioneer, one pass.');
    try {
      const res = await axios.post(`${API_URL}/tickets/claim-free`, {
        event_id: ev._id,
        attendee_uid: user.pi_uid,
        attendee_username: user.username
      });
      if (res.data.success) {
        setStatusMsg(`Pass locked in for "${ev.title}"! Your QR code is ready in My Passes.`);
        loadEvents();
        loadMyTickets(user.pi_uid);
        setActiveTab('tickets');
      }
    } catch (err) {
      setStatusMsg(err.response?.data?.error || 'Could not claim pass');
    }
  };

  const handlePaidTicket = async (ev) => {
    if (!user) return setStatusMsg('Sign in with Pi first to send Pi for this pass.');
    if (!ensurePiInitialized()) return setStatusMsg('Pi SDK not available in this window.');

    try {
      setStatusMsg(`Opening Pi wallet prompt for ${ev.price_pi} Pi...`);
      await window.Pi.createPayment(
        {
          amount: Number(ev.price_pi),
          memo: `PiProof ${ev.ticket_type}: ${ev.title}`,
          metadata: { event_id: ev._id, attendee_uid: user.pi_uid }
        },
        {
          onReadyForServerApproval: async (paymentId) => {
            await axios.post(`${API_URL}/payments/approve`, {
              paymentId,
              event_id: ev._id,
              attendee_uid: user.pi_uid,
              attendee_username: user.username
            });
          },
          onReadyForServerCompletion: async (paymentId, txid) => {
            const res = await axios.post(`${API_URL}/payments/complete`, {
              paymentId,
              txid
            });
            if (res.data.success) {
              setStatusMsg(`Payment settled! Your "${ev.title}" pass is now in My Passes.`);
              loadEvents();
              loadMyTickets(user.pi_uid);
              setActiveTab('tickets');
            }
          },
          onCancel: () => setStatusMsg('No worries — payment was cancelled.'),
          onError: (error) => setStatusMsg(`Payment hit a snag: ${error.message || error}`)
        }
      );
    } catch (err) {
      setStatusMsg(`Couldn't start payment: ${err.message}`);
    }
  };

  const submitCheckinCode = async (rawCode) => {
    const code = (rawCode || '').trim();
    if (!code) return;
    if (!user) {
      setStatusMsg('Sign in with Pi first to scan guests at the door.');
      return;
    }

    const now = Date.now();
    if (lastScannedRef.current.code === code && now - lastScannedRef.current.at < 2500) {
      return;
    }
    lastScannedRef.current = { code, at: now };

    setCheckinResult(null);
    try {
      const res = await axios.post(`${API_URL}/tickets/checkin`, {
        qr_secret: code,
        host_uid: user.pi_uid
      });
      setCheckinResult({ ok: true, data: res.data });
      setQrInput('');
      loadEvents();
      loadMyTickets(user.pi_uid);
      if (selectedHostEventId) {
        loadHostRoster(selectedHostEventId);
      }
    } catch (err) {
      setCheckinResult({
        ok: false,
        error: err.response?.data?.error || 'Check-in failed'
      });
    }
  };

  const handleStartCamera = async () => {
    if (!user) {
      setStatusMsg('Sign in with Pi first so your host ID is verified before scanning.');
      return;
    }
    if (cameraActive) {
      await stopCamera();
      return;
    }

    setCheckinResult(null);
    setCameraActive(true);

    setTimeout(async () => {
      try {
        const html5QrCode = new Html5Qrcode(SCANNER_ELEMENT_ID);
        scannerRef.current = html5QrCode;

        await html5QrCode.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 210, height: 210 } },
          async (decodedText) => {
            setQrInput(decodedText);
            await stopCamera();
            await submitCheckinCode(decodedText);
          },
          () => {}
        );
      } catch (err) {
        await stopCamera();
        setStatusMsg(
          `Camera couldn't start (${err.message || 'permission/HTTPS required'}). Paste the pass code below instead.`
        );
      }
    }, 60);
  };

  const handleCheckin = async (e) => {
    e.preventDefault();
    await submitCheckinCode(qrInput);
  };

  const fallbackCopy = (url) => {
    try {
      const tempInput = document.createElement('input');
      tempInput.value = url;
      document.body.appendChild(tempInput);
      tempInput.select();
      document.execCommand('copy');
      document.body.removeChild(tempInput);
      setStatusMsg(`Invite link copied: ${url}`);
    } catch {
      setStatusMsg(`Copy this invite link: ${url}`);
    }
  };

  const copyInvite = (ev) => {
    const slug = typeof ev === 'string' ? ev : ev?.slug;
    const url = slug
      ? `${window.location.origin}/?event=${slug}`
      : window.location.href;

    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard
        .writeText(url)
        .then(() => setStatusMsg(`Invite link copied: ${url}`))
        .catch(() => fallbackCopy(url));
    } else {
      fallbackCopy(url);
    }
  };

  const copySecret = (secret) => {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard
        .writeText(secret)
        .then(() => setStatusMsg('Pass secret copied! Drop it into Door & Roster or scan its QR code.'))
        .catch(() => fallbackCopy(secret));
    } else {
      fallbackCopy(secret);
    }
  };

  const downloadTicketPng = (ticket) => {
    const svgEl = document.getElementById(`qr-svg-${ticket._id}`);
    if (!svgEl) {
      setStatusMsg('QR code not ready yet — try again in a second.');
      return;
    }

    const serializer = new XMLSerializer();
    const svgString = serializer.serializeToString(svgEl);
    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);

    const qrImg = new Image();
    qrImg.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 960;
      canvas.height = 460;
      const ctx = canvas.getContext('2d');

      ctx.fillStyle = '#EDE9FE';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.fillStyle = '#0B0E14';
      ctx.fillRect(36, 36, 900, 400);

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(24, 24, 900, 400);
      ctx.lineWidth = 6;
      ctx.strokeStyle = '#0B0E14';
      ctx.strokeRect(24, 24, 900, 400);

      ctx.fillStyle = '#6D28D9';
      ctx.fillRect(27, 27, 22, 394);

      ctx.fillStyle = '#6D28D9';
      ctx.fillRect(72, 54, 178, 36);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 18px monospace';
      ctx.fillText('π PIPROOF PASS', 86, 78);

      ctx.fillStyle = '#F59E0B';
      ctx.fillRect(266, 54, 180, 36);
      ctx.strokeStyle = '#0B0E14';
      ctx.lineWidth = 3;
      ctx.strokeRect(266, 54, 180, 36);
      ctx.fillStyle = '#0B0E14';
      ctx.fillText(ticket.status === 'checked_in' ? 'USED AT DOOR' : 'VERIFIED ENTRY', 280, 78);

      const eventTitle = ticket.event_id?.title || 'PiProof Verified Event';
      ctx.fillStyle = '#0B0E14';
      ctx.font = 'bold 38px sans-serif';
      ctx.fillText(eventTitle.slice(0, 28), 72, 146);

      ctx.fillStyle = '#334155';
      ctx.font = 'bold 22px monospace';
      ctx.fillText(`PIONEER: @${ticket.attendee_username}`, 72, 194);

      const loc = ticket.event_id?.location || 'Pi Network';
      const when = ticket.event_id?.start_time || 'Scheduled Event';
      ctx.font = '19px sans-serif';
      ctx.fillText(`${loc}  •  ${when}`.slice(0, 46), 72, 234);

      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(72, 268, 520, 62);
      ctx.strokeStyle = '#0B0E14';
      ctx.lineWidth = 3;
      ctx.strokeRect(72, 268, 520, 62);
      ctx.fillStyle = '#6D28D9';
      ctx.font = 'bold 14px monospace';
      ctx.fillText('PASS SECRET', 86, 290);
      ctx.fillStyle = '#0B0E14';
      ctx.font = 'bold 17px monospace';
      ctx.fillText(ticket.qr_secret.slice(0, 36), 86, 316);

      ctx.fillStyle = '#475569';
      ctx.font = 'bold 15px monospace';
      ctx.fillText('1 KYC VERIFIED PIONEER = 1 PASS  •  PI NETWORK', 72, 378);

      ctx.save();
      ctx.setLineDash([10, 8]);
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#0B0E14';
      ctx.beginPath();
      ctx.moveTo(632, 34);
      ctx.lineTo(632, 414);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(674, 88, 210, 210);
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#0B0E14';
      ctx.strokeRect(674, 88, 210, 210);
      ctx.drawImage(qrImg, 690, 104, 178, 178);

      ctx.fillStyle = '#0B0E14';
      ctx.font = 'bold 16px monospace';
      ctx.fillText('SCAN AT GATE', 718, 332);

      URL.revokeObjectURL(url);

      const link = document.createElement('a');
      const safeName = eventTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      link.download = `piproof-pass-${safeName || 'ticket'}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
      setStatusMsg(`Downloaded pass image for "${eventTitle}"!`);
    };
    qrImg.src = url;
  };

  const myHostedEvents = user
    ? events.filter((ev) => ev.host_uid === user.pi_uid)
    : [];

  const displayedEvents = events
    .filter((ev) => {
      if (focusedSlug && ev.slug !== focusedSlug) return false;
      if (typeFilter === 'free' && ev.ticket_type !== 'free') return false;
      if (typeFilter === 'paid' && ev.ticket_type === 'free') return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const hit =
          ev.title?.toLowerCase().includes(q) ||
          ev.location?.toLowerCase().includes(q) ||
          ev.host_username?.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (sortBy === 'spots') {
        return (b.max_capacity - b.tickets_claimed) - (a.max_capacity - a.tickets_claimed);
      }
      if (sortBy === 'popular') {
        return b.tickets_claimed - a.tickets_claimed;
      }
      return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    });

  return (
    <div>
      {fullscreenPass && (
        <div className="modal-backdrop" onClick={() => setFullscreenPass(null)}>
          <div className="modal-pass-card" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <span className="tag tag-purple">π PROOF GATE PASS</span>
              <span className={`tag ${fullscreenPass.status === 'checked_in' ? 'tag-gold' : ''}`}>
                {fullscreenPass.status === 'checked_in' ? 'USED' : 'READY TO SCAN'}
              </span>
            </div>

            <h2 style={{ margin: '6px 0 4px', fontSize: '1.35rem' }}>
              {fullscreenPass.event_id?.title || 'Verified Event Pass'}
            </h2>
            <div style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: '0.8rem', color: 'var(--ink-soft)' }}>
              @{fullscreenPass.attendee_username}
            </div>

            <div className="modal-qr-wrap">
              <QRCodeSVG value={fullscreenPass.qr_secret} size={220} />
            </div>

            <code className="secret-code" style={{ marginBottom: 14 }}>
              {fullscreenPass.qr_secret}
            </code>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                onClick={() => downloadTicketPng(fullscreenPass)}
                className="btn btn-gold"
                style={{ flex: 1 }}
              >
                Download PNG
              </button>
              <button
                onClick={() => copySecret(fullscreenPass.qr_secret)}
                className="btn btn-purple"
                style={{ flex: 1 }}
              >
                Copy Code
              </button>
              <button
                onClick={() => setFullscreenPass(null)}
                className="btn btn-dark"
                style={{ width: '100%' }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      <header className="topbar">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="tag tag-purple">π PROOF</span>
            <h1 style={{ margin: 0, fontSize: '1.58rem', letterSpacing: '-0.02em' }}>
              PiProof
            </h1>
          </div>
          <p className="topbar-sub">
            Real Pioneers only — anti-scalper passes, Pi stakes &amp; instant QR entry.
          </p>
        </div>

        {user ? (
          <div className="user-chip">
            <div style={{ fontWeight: 700 }}>@{user.username}</div>
            <div style={{ fontSize: '0.72rem', color: '#DDD6FE', fontFamily: 'JetBrains Mono, monospace' }}>
              VERIFIED • {user.pi_uid.slice(0, 10)}...
            </div>
          </div>
        ) : (
          <button onClick={handlePiLogin} className="btn btn-gold">
            Sign in with Pi
          </button>
        )}
      </header>

      {statusMsg && (
        <div className="status-bar">
          <span>{statusMsg}</span>
          <button onClick={() => setStatusMsg('')} className="btn btn-sm">
            Got it
          </button>
        </div>
      )}

      <nav className="nav-strip">
        <button
          onClick={() => {
            setFocusedSlug(null);
            setActiveTab('events');
          }}
          className={`btn ${activeTab === 'events' ? 'btn-purple' : ''}`}
        >
          Events ({events.length})
        </button>
        <button
          onClick={() => setActiveTab('create')}
          className={`btn ${activeTab === 'create' ? 'btn-purple' : ''}`}
        >
          Host Event
        </button>
        <button
          onClick={() => setActiveTab('tickets')}
          className={`btn ${activeTab === 'tickets' ? 'btn-purple' : ''}`}
        >
          My Passes ({myTickets.length})
        </button>
        <button
          onClick={() => setActiveTab('checkin')}
          className={`btn ${activeTab === 'checkin' ? 'btn-purple' : ''}`}
        >
          Door &amp; Roster
        </button>
      </nav>

      {activeTab === 'events' && (
        <div className="stack-lg">
          <div className="panel" style={{ padding: '14px 18px' }}>
            <div className="filter-row">
              <div className="filter-group">
                <button
                  onClick={() => setTypeFilter('all')}
                  className={`btn btn-sm ${typeFilter === 'all' ? 'btn-dark' : ''}`}
                >
                  All
                </button>
                <button
                  onClick={() => setTypeFilter('free')}
                  className={`btn btn-sm ${typeFilter === 'free' ? 'btn-dark' : ''}`}
                >
                  Free Drops
                </button>
                <button
                  onClick={() => setTypeFilter('paid')}
                  className={`btn btn-sm ${typeFilter === 'paid' ? 'btn-dark' : ''}`}
                >
                  Paid &amp; Deposits
                </button>
              </div>

              {focusedSlug && (
                <button
                  onClick={() => {
                    setFocusedSlug(null);
                    window.history.replaceState({}, '', window.location.pathname);
                  }}
                  className="btn btn-sm btn-gold"
                >
                  Show All Events
                </button>
              )}
            </div>

            <div className="search-sort-bar">
              <input
                className="input"
                placeholder="Search by event name, city, or @host..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              <select
                className="input"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                style={{ minWidth: 165 }}
              >
                <option value="newest">Sort: Newest</option>
                <option value="spots">Sort: Most Spots Left</option>
                <option value="popular">Sort: Most Claimed</option>
              </select>
            </div>
          </div>

          {displayedEvents.length === 0 ? (
            <div className="panel">
              <p style={{ margin: 0, fontWeight: 700 }}>
                Nothing matches this view yet. Hit <strong>Host Event</strong> to spin up a new gathering!
              </p>
            </div>
          ) : (
            displayedEvents.map((ev, index) => {
              const soldOut = ev.tickets_claimed >= ev.max_capacity;
              const isPaidOrDeposit = ev.ticket_type !== 'free';
              const pct = Math.min(100, Math.round((ev.tickets_claimed / Math.max(1, ev.max_capacity)) * 100));

              return (
                <article
                  key={ev._id}
                  className={`event-card ${index % 2 === 1 ? 'variant-gold' : ''}`}
                >
                  <div className="event-top">
                    <div style={{ flex: 1 }}>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <span className={`tag ${isPaidOrDeposit ? 'tag-gold' : 'tag-purple'}`}>
                          {ev.ticket_type === 'free'
                            ? 'FREE · 1 HUMAN = 1 PASS'
                            : `${ev.ticket_type.toUpperCase()} · ${ev.price_pi} π`}
                        </span>
                        <span className="tag">
                          {soldOut ? 'FULL HOUSE' : `${Math.max(0, ev.max_capacity - ev.tickets_claimed)} SPOTS LEFT`}
                        </span>
                      </div>

                      <h2 className="event-title">{ev.title}</h2>
                      {ev.description && <p className="event-desc">{ev.description}</p>}
                    </div>

                    <div className="event-actions">
                      {soldOut ? (
                        <button disabled className="btn">
                          Spots Full
                        </button>
                      ) : ev.ticket_type === 'free' ? (
                        <button onClick={() => handleClaimFree(ev)} className="btn btn-purple">
                          Grab Free Pass
                        </button>
                      ) : (
                        <button onClick={() => handlePaidTicket(ev)} className="btn btn-gold">
                          Pay {ev.price_pi} π
                        </button>
                      )}
                      <button onClick={() => copyInvite(ev)} className="btn btn-sm">
                        Share Invite
                      </button>
                    </div>
                  </div>

                  <div className="cap-wrap">
                    <div className="cap-head">
                      <span>CAPACITY FILL</span>
                      <span>
                        {ev.tickets_claimed} / {ev.max_capacity} ({pct}%)
                      </span>
                    </div>
                    <div className="cap-track">
                      <div
                        className={`cap-fill ${index % 2 === 1 ? 'gold' : ''}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  <div className="meta-grid">
                    <div className="meta-cell">
                      <span className="meta-label">Hosted By</span>
                      <span className="meta-value">@{ev.host_username}</span>
                    </div>
                    <div className="meta-cell">
                      <span className="meta-label">Entry Rule</span>
                      <span className="meta-value">
                        {ev.ticket_type === 'free'
                          ? '1 Verified Pioneer = 1 Pass'
                          : `${ev.price_pi} Pi (${ev.ticket_type})`}
                      </span>
                    </div>
                    <div className="meta-cell">
                      <span className="meta-label">Spot</span>
                      <span className="meta-value">{ev.location || 'Online'}</span>
                    </div>
                    <div className="meta-cell">
                      <span className="meta-label">When</span>
                      <span className="meta-value">{ev.start_time || 'TBA'}</span>
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>
      )}

      {activeTab === 'create' && (
        <div className="panel" style={{ maxWidth: 560 }}>
          <h2 style={{ marginTop: 0, marginBottom: 4 }}>Host an Event</h2>
          <p className="event-desc" style={{ marginBottom: 16 }}>
            Set the rules—block duplicate bot claims with KYC or ask for a Pi stake so seats don't go empty.
          </p>
          <form onSubmit={handleCreateEvent} style={{ display: 'grid', gap: 14 }}>
            <div className="field">
              <label>What are we calling it?</label>
              <input
                className="input"
                placeholder="Kali Chambers"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </div>

            <div className="field">
              <label>The Vibe / Details</label>
              <textarea
                className="input"
                rows={3}
                placeholder="Drop what guests should know before pulling up..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div className="field">
                <label>Where</label>
                <input
                  className="input"
                  placeholder="Port Harcourt"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                />
              </div>
              <div className="field">
                <label>When</label>
                <input
                  className="input"
                  placeholder="Dec 21, 2026 12:00 AM"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                />
              </div>
            </div>

            <div className="field">
              <label>Pass Mode</label>
              <select
                className="input"
                value={ticketType}
                onChange={(e) => setTicketType(e.target.value)}
              >
                <option value="free">Free — 1 Verified Human = 1 Pass</option>
                <option value="paid">Paid Ticket — Send Pi to Enter</option>
                <option value="deposit">Refundable Deposit — Anti-No-Show Stake</option>
              </select>
            </div>

            {ticketType !== 'free' && (
              <div className="field">
                <label>Amount (Pi)</label>
                <input
                  className="input"
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={pricePi}
                  onChange={(e) => setPricePi(e.target.value)}
                  required
                />
              </div>
            )}

            <div className="field">
              <label>How Many Guests?</label>
              <input
                className="input"
                type="number"
                min="1"
                value={maxCapacity}
                onChange={(e) => setMaxCapacity(e.target.value)}
                required
              />
            </div>

            <button type="submit" className="btn btn-purple">
              Launch Event
            </button>
          </form>
        </div>
      )}

      {activeTab === 'tickets' && (
        <div className="stack-lg">
          {!user ? (
            <div className="panel">
              <p style={{ margin: 0, fontWeight: 700 }}>
                Sign in with Pi first to pull up your passes and QR codes.
              </p>
            </div>
          ) : myTickets.length === 0 ? (
            <div className="panel">
              <p style={{ margin: 0, fontWeight: 700 }}>
                No passes in your wallet yet — head to Events and grab one!
              </p>
            </div>
          ) : (
            myTickets.map((t) => (
              <div key={t._id} className="ticket-pass">
                <div style={{ flex: '1 1 280px' }}>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                    <span className={`tag ${t.status === 'checked_in' ? 'tag-gold' : 'tag-purple'}`}>
                      {t.status === 'checked_in' ? 'USED AT DOOR' : 'VALID PASS'}
                    </span>
                    <span className="tag">@{t.attendee_username}</span>
                  </div>

                  <h3 style={{ margin: '0 0 8px', fontSize: '1.28rem' }}>
                    {t.event_id?.title || 'Event Pass'}
                  </h3>

                  <span className="meta-label">Pass Code</span>
                  <code className="secret-code">{t.qr_secret}</code>

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      onClick={() => downloadTicketPng(t)}
                      className="btn btn-sm btn-gold"
                    >
                      Download Pass (PNG)
                    </button>
                    <button
                      onClick={() => setFullscreenPass(t)}
                      className="btn btn-sm"
                    >
                      Fullscreen QR
                    </button>
                    <button
                      onClick={() => copySecret(t.qr_secret)}
                      className="btn btn-sm btn-purple"
                    >
                      Copy Code
                    </button>
                  </div>
                </div>

                <div
                  className="ticket-stub-divider"
                  onClick={() => setFullscreenPass(t)}
                  style={{ cursor: 'pointer' }}
                  title="Tap to enlarge for door scan"
                >
                  <div className="qr-box">
                    <QRCodeSVG id={`qr-svg-${t._id}`} value={t.qr_secret} size={118} />
                  </div>
                  <span style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: '0.7rem', fontWeight: 700 }}>
                    TAP TO ENLARGE
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {activeTab === 'checkin' && (
        <div className="stack-lg">
          <div className="panel">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 8 }}>
              <h2 style={{ margin: 0 }}>Door Check-In</h2>
              <button
                type="button"
                onClick={handleStartCamera}
                className={`btn btn-sm ${cameraActive ? 'btn-dark' : 'btn-gold'}`}
              >
                {cameraActive ? 'Stop Camera' : '📷 Open Camera Scanner'}
              </button>
            </div>

            <p className="event-desc" style={{ marginBottom: 14 }}>
              Point your camera at a guest's QR code or paste their pass code below to verify entry.
            </p>

            {cameraActive && (
              <div className="scanner-box">
                <div id={SCANNER_ELEMENT_ID} className="scanner-viewport" />
              </div>
            )}

            <div className="scanner-or">Or enter pass code manually</div>

            <form onSubmit={handleCheckin} style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <input
                className="input"
                style={{ flex: '1 1 240px' }}
                placeholder="Paste guest pass code..."
                value={qrInput}
                onChange={(e) => setQrInput(e.target.value)}
                required
              />
              <button type="submit" className="btn btn-purple">
                Verify Entry
              </button>
            </form>

            {checkinResult && (
              <div
                className="status-bar"
                style={{
                  marginTop: 16,
                  marginBottom: 0,
                  borderLeftColor: checkinResult.ok ? '#6D28D9' : '#DC2626',
                  background: checkinResult.ok ? 'rgba(109, 40, 217, 0.14)' : 'rgba(254, 202, 202, 0.92)'
                }}
              >
                {checkinResult.ok ? (
                  <span>
                    Checked in @{checkinResult.data.attendee} ({checkinResult.data.ticket_type.toUpperCase()}) — good to go!
                  </span>
                ) : (
                  <span>{checkinResult.error}</span>
                )}
              </div>
            )}
          </div>

          <div className="panel">
            <h2 style={{ marginTop: 0, marginBottom: 4 }}>My Hosted Events &amp; Guest Roster</h2>
            <p className="event-desc" style={{ marginBottom: 14 }}>
              Inspect who claimed a pass, who checked in at the door, and who is still pending (or a deposit no-show).
            </p>

            {!user ? (
              <p style={{ margin: 0, fontWeight: 700 }}>
                Sign in with Pi to manage your hosted events.
              </p>
            ) : myHostedEvents.length === 0 ? (
              <p style={{ margin: 0, fontWeight: 700 }}>
                You haven't hosted any events yet. Switch to <strong>Host Event</strong> to publish one.
              </p>
            ) : (
              <div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {myHostedEvents.map((ev) => (
                    <button
                      key={ev._id}
                      onClick={() => loadHostRoster(ev._id)}
                      className={`btn btn-sm ${selectedHostEventId === ev._id ? 'btn-purple' : ''}`}
                    >
                      {ev.title} ({ev.tickets_claimed}/{ev.max_capacity})
                    </button>
                  ))}
                </div>

                {loadingRoster && (
                  <p style={{ fontWeight: 700, marginTop: 14 }}>Loading guest roster...</p>
                )}

                {rosterData && !loadingRoster && (
                  <div style={{ marginTop: 16 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                      <div>
                        <span className="tag tag-purple">
                          {rosterData.event.ticket_type.toUpperCase()}
                          {rosterData.event.ticket_type !== 'free' ? ` · ${rosterData.event.price_pi} π` : ''}
                        </span>
                        <h3 style={{ margin: '6px 0 0' }}>{rosterData.event.title}</h3>
                      </div>
                      <button
                        onClick={() => copyInvite(rosterData.event)}
                        className="btn btn-sm btn-gold"
                      >
                        Copy Invite Link
                      </button>
                    </div>

                    <div className="stat-strip">
                      <div className="stat-box">
                        <span className="meta-label">Claimed</span>
                        <span className="meta-value">{rosterData.stats.total_claimed}</span>
                      </div>
                      <div className="stat-box">
                        <span className="meta-label">Checked In</span>
                        <span className="meta-value">{rosterData.stats.checked_in}</span>
                      </div>
                      <div className="stat-box">
                        <span className="meta-label">
                          {rosterData.event.ticket_type === 'deposit' ? 'Pending / No-Show' : 'Not Scanned'}
                        </span>
                        <span className="meta-value">{rosterData.stats.pending_or_noshow}</span>
                      </div>
                    </div>

                    {rosterData.attendees.length === 0 ? (
                      <p style={{ marginTop: 14, color: 'var(--ink-soft)' }}>
                        No guests have claimed a pass for this event yet.
                      </p>
                    ) : (
                      <div className="roster-list">
                        {rosterData.attendees.map((guest) => (
                          <div key={guest._id} className="roster-row">
                            <div>
                              <strong>@{guest.attendee_username}</strong>
                              <div style={{ fontSize: '0.74rem', fontFamily: 'JetBrains Mono, monospace', color: 'var(--ink-soft)' }}>
                                UID {guest.attendee_uid.slice(0, 10)}...
                                {guest.txid ? ` • TX ${guest.txid.slice(0, 8)}...` : ''}
                              </div>
                            </div>
                            <span className={`tag ${guest.status === 'checked_in' ? 'tag-purple' : 'tag-gold'}`}>
                              {guest.status === 'checked_in'
                                ? 'CHECKED IN'
                                : rosterData.event.ticket_type === 'deposit'
                                ? 'DEPOSIT LOCKED'
                                : 'ISSUED'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}