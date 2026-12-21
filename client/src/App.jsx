import { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import { QRCodeSVG } from 'qrcode.react';
import { Html5Qrcode } from 'html5-qrcode';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';
const SCANNER_ELEMENT_ID = 'piproof-qr-reader';
const IS_SANDBOX = import.meta.env.VITE_PI_SANDBOX !== 'false';
const CLOUD_NAME = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME || '';
const CLOUD_PRESET = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET || '';

const COVER_PRESETS = [
  { id: 'preset:purple', label: 'Pi Violet', cls: 'cover-preset-purple' },
  { id: 'preset:gold', label: 'Gold Rush', cls: 'cover-preset-gold' },
  { id: 'preset:dark', label: 'Obsidian', cls: 'cover-preset-dark' },
  { id: 'preset:grid', label: 'Draft Grid', cls: 'cover-preset-grid' }
];

const isPresetCover = (val) => typeof val === 'string' && val.startsWith('preset:');
const presetClass = (val) => {
  const found = COVER_PRESETS.find((p) => p.id === val);
  return found ? found.cls : 'cover-preset-purple';
};

async function compressAndUploadCover(file, onStatus) {
  if (!file.type.startsWith('image/')) {
    throw new Error('Pick an image file (JPG, PNG, or WebP).');
  }
  if (!CLOUD_NAME || !CLOUD_PRESET) {
    throw new Error('Cloudinary upload is not configured; choose a preset or paste an HTTPS URL.');
  }

  onStatus?.('Compressing photo...');
  const bitmap = await createImageBitmap(file);
  const maxW = 1200;
  const scale = Math.min(1, maxW / bitmap.width);
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();

  const blob = await new Promise((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', 0.78)
  );
  if (!blob) throw new Error('Could not compress image.');

  onStatus?.('Uploading cover...');
  const form = new FormData();
  form.append('file', blob, 'event-cover.jpg');
  form.append('upload_preset', CLOUD_PRESET);

  const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUD_NAME}/image/upload`, {
    method: 'POST',
    body: form
  });
  const data = await res.json();
  if (!res.ok || !data.secure_url) {
    throw new Error(data.error?.message || 'Upload failed.');
  }
  return data.secure_url;
}

const formatEventTime = (val) => {
  if (!val) return 'TBA';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return val;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
};

const isEventEnded = (val) => {
  if (!val) return false;
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return false;
  return d.getTime() < Date.now();
};

const toDatetimeLocalValue = (val) => {
  if (!val) return '';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export default function App() {
  const [user, setUser] = useState(null);
  const [toast, setToast] = useState(null);
  const [events, setEvents] = useState([]);
  const [loadingEvents, setLoadingEvents] = useState(true);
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
  const [bannerUrl, setBannerUrl] = useState('preset:purple');
  const [ticketType, setTicketType] = useState('free');
  const [pricePi, setPricePi] = useState(1);
  const [maxCapacity, setMaxCapacity] = useState(50);
  const [uploadingCover, setUploadingCover] = useState(false);

  // Modals
  const [fullscreenPass, setFullscreenPass] = useState(null);
  const [savedImageModal, setSavedImageModal] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [editTarget, setEditTarget] = useState(null);
  const [editForm, setEditForm] = useState({
    title: '',
    description: '',
    location: '',
    start_time: '',
    banner_url: 'preset:purple',
    max_capacity: 50
  });
  const [savingEdit, setSavingEdit] = useState(false);

  // Host Dashboard roster state
  const [selectedHostEventId, setSelectedHostEventId] = useState(null);
  const [rosterData, setRosterData] = useState(null);
  const [loadingRoster, setLoadingRoster] = useState(false);
  const [rosterSearch, setRosterSearch] = useState('');

  // Door check-in & camera scanner state
  const [qrInput, setQrInput] = useState('');
  const [checkinResult, setCheckinResult] = useState(null);
  const [cameraActive, setCameraActive] = useState(false);

  const scannerRef = useRef(null);
  const lastScannedRef = useRef({ code: '', at: 0 });
  const piInitDoneRef = useRef(false);
  const toastTimerRef = useRef(null);
  const userRef = useRef(null);
  const savedImageUrlRef = useRef(null);

  const showToast = (msg, type = 'info') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ msg, type });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
    }, 4200);
  };

  const closeSavedImageModal = () => {
    if (savedImageUrlRef.current) {
      URL.revokeObjectURL(savedImageUrlRef.current);
      savedImageUrlRef.current = null;
    }
    setSavedImageModal(null);
  };

  const saveOrShareFile = async (blob, filename, title, onImageFallback) => {
    const isPiBrowser = /PiBrowser|Pi Network/i.test(navigator.userAgent);
    const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' });

    if (!isPiBrowser && navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title });
        return 'shared';
      } catch (err) {
        if (err?.name === 'AbortError') return 'cancelled';
      }
    }

    if (blob.type === 'image/png' && typeof onImageFallback === 'function') {
      if (savedImageUrlRef.current) {
        URL.revokeObjectURL(savedImageUrlRef.current);
      }
      const blobUrl = URL.createObjectURL(blob);
      savedImageUrlRef.current = blobUrl;
      onImageFallback({ blob, previewUrl: blobUrl, filename, title });
      return 'preview';
    }

    const url = URL.createObjectURL(blob);
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);

    try {
      if (isIOS || isPiBrowser) {
        window.open(url, '_blank', 'noopener,noreferrer');
        return 'opened';
      }

      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      return 'downloaded';
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 15000);
    }
  };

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
    setLoadingEvents(true);
    try {
      const res = await axios.get(`${API_URL}/events`);
      if (res.data.success) setEvents(res.data.events);
    } catch (err) {
      console.error('Failed to load events:', err.message);
    } finally {
      setLoadingEvents(false);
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
      showToast(err.response?.data?.error || 'Could not load guest roster.', 'error');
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
    fetch(API_URL.replace(/\/api\/?$/, '/'), { method: 'GET' }).catch(() => {});
    loadEvents();

    const interceptorId = axios.interceptors.response.use(
      (response) => response,
      (error) => {
        const status = error.response?.status;
        const url = error.config?.url || '';
        const isAuthVerify = url.includes('/auth/verify');

        if (status === 401 && !isAuthVerify && userRef.current) {
          delete axios.defaults.headers.common['Authorization'];
          setUser(null);
          setMyTickets([]);
          setSelectedHostEventId(null);
          setRosterData(null);
          showToast('Session expired — please sign in with Pi again.', 'error');
        }
        return Promise.reject(error);
      }
    );

    const handleVisibility = () => {
      if (document.hidden) {
        stopCamera();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      axios.interceptors.response.eject(interceptorId);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (savedImageUrlRef.current) {
        URL.revokeObjectURL(savedImageUrlRef.current);
        savedImageUrlRef.current = null;
      }
      stopCamera();
    };
  }, []);

  useEffect(() => {
    if (fullscreenPass || savedImageModal || deleteTarget || editTarget) {
      document.body.style.overflow = 'hidden';
      if (cameraActive) stopCamera();
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [fullscreenPass, savedImageModal, deleteTarget, editTarget, cameraActive]);

  useEffect(() => {
    if (activeTab !== 'checkin' && cameraActive) {
      stopCamera();
    }
  }, [activeTab, cameraActive]);

  useEffect(() => {
    userRef.current = user;
    if (user?.pi_uid) {
      loadMyTickets(user.pi_uid);
    }
  }, [user]);

  const onIncompletePaymentFound = (payment) => {
    showToast(`Heads up: unfinished payment (${payment.identifier}) needs attention.`, 'info');
  };

  const handlePiLogin = async () => {
    if (!ensurePiInitialized()) {
      showToast('Pi SDK not found here — open this link inside the Pi Sandbox/Browser.', 'error');
      return;
    }
    try {
      showToast('Waking up Pi authentication...', 'info');
      const auth = await window.Pi.authenticate(['username', 'payments'], onIncompletePaymentFound);
      const verifyPayload = { accessToken: auth.accessToken };
      let res;
      try {
        res = await axios.post(`${API_URL}/auth/verify`, verifyPayload, { timeout: 20000 });
      } catch (firstErr) {
        if (!firstErr.response) {
          await new Promise((r) => setTimeout(r, 1500));
          res = await axios.post(`${API_URL}/auth/verify`, verifyPayload, { timeout: 25000 });
        } else {
          throw firstErr;
        }
      }
      if (res.data.success) {
        if (res.data.token) {
          axios.defaults.headers.common['Authorization'] = `Bearer ${res.data.token}`;
        }
        setUser(res.data.user);
        showToast(`Welcome in, @${res.data.user.username}! Your Pi identity is verified.`, 'success');
      }
    } catch (err) {
      delete axios.defaults.headers.common['Authorization'];
      setUser(null);
      const msg = err.response?.data?.error || err.message || 'Network error';
      showToast(`Couldn't complete Pi sign-in: ${msg}`, 'error');
    }
  };

  const handleCreateEvent = async (e) => {
    e.preventDefault();
    if (!user) return showToast('Tap "Sign in with Pi" first so we know you’re the host.', 'info');
    try {
      const res = await axios.post(`${API_URL}/events`, {
        host_uid: user.pi_uid,
        host_username: user.username,
        title,
        description,
        location,
        start_time: startTime,
        banner_url: bannerUrl,
        ticket_type: ticketType,
        price_pi: ticketType === 'free' ? 0 : Number(pricePi),
        max_capacity: Number(maxCapacity)
      });
      if (res.data.success) {
        setTitle('');
        setDescription('');
        setLocation('');
        setStartTime('');
        setBannerUrl('preset:purple');
        showToast(`"${res.data.event.title}" is live! Grab your spot or share the invite link.`, 'success');
        setActiveTab('events');
        loadEvents();
      }
    } catch (err) {
      showToast(`Couldn't publish event: ${err.response?.data?.error || err.message}`, 'error');
    }
  };

  const confirmDeleteEvent = async () => {
    if (!deleteTarget || !user) return;
    setDeleting(true);
    try {
      const res = await axios.delete(`${API_URL}/events/${deleteTarget._id}`, {
        data: { host_uid: user.pi_uid }
      });
      if (res.data.success) {
        showToast(`Deleted "${deleteTarget.title}" and cleared its passes.`, 'success');
        if (selectedHostEventId === deleteTarget._id) {
          setSelectedHostEventId(null);
          setRosterData(null);
        }
        setDeleteTarget(null);
        loadEvents();
        loadMyTickets(user.pi_uid);
      }
    } catch (err) {
      showToast(err.response?.data?.error || 'Could not delete event.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const openEditModal = (ev) => {
    setEditTarget(ev);
    setEditForm({
      title: ev.title || '',
      description: ev.description || '',
      location: ev.location || '',
      start_time: toDatetimeLocalValue(ev.start_time),
      banner_url: ev.banner_url || 'preset:purple',
      max_capacity: ev.max_capacity || 50
    });
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!editTarget || !user) return;
    setSavingEdit(true);
    try {
      const res = await axios.put(`${API_URL}/events/${editTarget._id}`, {
        host_uid: user.pi_uid,
        title: editForm.title,
        description: editForm.description,
        location: editForm.location,
        start_time: editForm.start_time,
        banner_url: editForm.banner_url,
        max_capacity: Number(editForm.max_capacity)
      });
      if (res.data.success) {
        showToast(`Updated "${res.data.event.title}"!`, 'success');
        setEditTarget(null);
        loadEvents();
        if (selectedHostEventId === editTarget._id) {
          loadHostRoster(editTarget._id);
        }
      }
    } catch (err) {
      showToast(err.response?.data?.error || 'Could not update event.', 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleManualCheckin = async (ticketId) => {
    if (!user) return;
    try {
      const res = await axios.post(`${API_URL}/tickets/checkin-manual`, {
        ticket_id: ticketId,
        host_uid: user.pi_uid
      });
      if (res.data.success) {
        showToast(`Checked in @${res.data.attendee}!`, 'success');
        if (selectedHostEventId) loadHostRoster(selectedHostEventId);
        loadMyTickets(user.pi_uid);
      }
    } catch (err) {
      showToast(err.response?.data?.error || 'Manual check-in failed.', 'error');
    }
  };

  const handleClaimFree = async (ev) => {
    if (!user) return showToast('Sign in with Pi first — one verified Pioneer, one pass.', 'info');
    try {
      const res = await axios.post(`${API_URL}/tickets/claim-free`, {
        event_id: ev._id,
        attendee_uid: user.pi_uid,
        attendee_username: user.username
      });
      if (res.data.success) {
        showToast(`Pass locked in for "${ev.title}"! Your QR code is ready in My Passes.`, 'success');
        loadEvents();
        loadMyTickets(user.pi_uid);
        setActiveTab('tickets');
      }
    } catch (err) {
      showToast(err.response?.data?.error || 'Could not claim pass', 'error');
    }
  };

  const handlePaidTicket = async (ev) => {
    if (!user) return showToast('Sign in with Pi first to send Pi for this pass.', 'info');
    if (!ensurePiInitialized()) return showToast('Pi SDK not available in this window.', 'error');

    try {
      showToast(`Opening Pi wallet prompt for ${ev.price_pi} Pi...`, 'info');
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
              showToast(`Payment settled! Your "${ev.title}" pass is now in My Passes.`, 'success');
              loadEvents();
              loadMyTickets(user.pi_uid);
              setActiveTab('tickets');
            }
          },
          onCancel: () => showToast('No worries — payment was cancelled.', 'info'),
          onError: (error) => showToast(`Payment hit a snag: ${error.message || error}`, 'error')
        }
      );
    } catch (err) {
      showToast(`Couldn't start payment: ${err.message}`, 'error');
    }
  };

  const submitCheckinCode = async (rawCode) => {
    const code = (rawCode || '').trim();
    if (!code) return;
    if (!user) {
      showToast('Sign in with Pi first to scan guests at the door.', 'info');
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
      showToast(`Checked in @${res.data.attendee}!`, 'success');
      setQrInput('');
      loadEvents();
      loadMyTickets(user.pi_uid);
      if (selectedHostEventId) {
        loadHostRoster(selectedHostEventId);
      }
    } catch (err) {
      const msg = err.response?.data?.error || 'Check-in failed';
      setCheckinResult({ ok: false, error: msg });
      showToast(msg, 'error');
    }
  };

  const handleStartCamera = async () => {
    if (!user) {
      showToast('Sign in with Pi first so your host ID is verified before scanning.', 'info');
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
        showToast(
          `Camera couldn't start (${err.message || 'permission/HTTPS required'}). Paste the pass code below instead.`,
          'error'
        );
      }
    }, 60);
  };

  const handleCheckin = async (e) => {
    e.preventDefault();
    await submitCheckinCode(qrInput);
  };

  const buildRosterCsv = () => {
    if (!rosterData?.attendees?.length) return '';
    const header = ['Username', 'Pi UID', 'Status', 'Checked In At', 'TxID'];
    const rows = rosterData.attendees.map((a) => [
      `@${a.attendee_username}`,
      a.attendee_uid,
      a.status,
      a.checked_in_at ? new Date(a.checked_in_at).toISOString() : '',
      a.txid || ''
    ]);
    return [header, ...rows]
      .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
      .join('\n');
  };

  const fallbackCopy = (url) => {
    try {
      const tempInput = document.createElement('input');
      tempInput.value = url;
      document.body.appendChild(tempInput);
      tempInput.select();
      document.execCommand('copy');
      document.body.removeChild(tempInput);
      showToast('Copied!', 'success');
    } catch {
      showToast('Copy not supported here.', 'info');
    }
  };

  const copyRosterCsv = () => {
    const csv = buildRosterCsv();
    if (!csv) {
      showToast('No attendees to copy yet.', 'info');
      return;
    }
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard
        .writeText(csv)
        .then(() => showToast('Roster CSV copied to clipboard!', 'success'))
        .catch(() => fallbackCopy(csv));
    } else {
      fallbackCopy(csv);
    }
  };

  const exportRosterCsv = async () => {
    const csv = buildRosterCsv();
    if (!csv) {
      showToast('No attendees to export yet.', 'info');
      return;
    }

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const safeName = (rosterData.event?.title || 'event').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const filename = `piproof-roster-${safeName}.csv`;
    const mode = await saveOrShareFile(
      blob,
      filename,
      `PiProof Roster — ${rosterData.event?.title || 'Event'}`
    );

    if (mode === 'cancelled') return;
    showToast(
      mode === 'shared'
        ? `Shared CSV roster for "${rosterData.event?.title}"!`
        : `Exported CSV roster for "${rosterData.event?.title}"!`,
      'success'
    );
  };

  const copyInvite = (ev) => {
    const slug = typeof ev === 'string' ? ev : ev?.slug;
    const url = slug
      ? `${window.location.origin}/?event=${slug}`
      : window.location.href;

    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard
        .writeText(url)
        .then(() => showToast('Invite link copied!', 'success'))
        .catch(() => fallbackCopy(url));
    } else {
      fallbackCopy(url);
    }
  };

  const copySecret = (secret) => {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard
        .writeText(secret)
        .then(() => showToast('Pass secret copied!', 'success'))
        .catch(() => fallbackCopy(secret));
    } else {
      fallbackCopy(secret);
    }
  };

  const downloadTicketPng = (ticket) => {
    const svgEl = document.getElementById(`qr-svg-${ticket._id}`);
    if (!svgEl) {
      showToast('QR code not ready yet — try again in a second.', 'info');
      return;
    }

    const serializer = new XMLSerializer();
    const svgString = serializer.serializeToString(svgEl);
    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);

    const renderCanvas = (bannerImg = null) => {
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

        // Blended top cover strip inside pass stub
        ctx.save();
        ctx.beginPath();
        ctx.rect(27, 27, 894, 72);
        ctx.clip();
        if (bannerImg) {
          ctx.globalAlpha = 0.2;
          ctx.filter = 'grayscale(100%) contrast(1.25)';
          ctx.drawImage(bannerImg, 27, -20, 894, 170);
          ctx.filter = 'none';
        } else {
          const grad = ctx.createLinearGradient(27, 27, 921, 99);
          grad.addColorStop(0, '#EDE9FE');
          grad.addColorStop(1, '#FEF3C7');
          ctx.fillStyle = grad;
          ctx.fillRect(27, 27, 894, 72);
        }
        ctx.restore();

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
        const when = formatEventTime(ticket.event_id?.start_time);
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

        canvas.toBlob(async (blob) => {
          URL.revokeObjectURL(url);
          if (!blob) {
            showToast('Could not build PNG image.', 'error');
            return;
          }
          const safeName = eventTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-');
          const mode = await saveOrShareFile(
            blob,
            `piproof-pass-${safeName || 'ticket'}.png`,
            `PiProof Pass — ${eventTitle}`,
            (preview) => setSavedImageModal(preview)
          );
          if (mode === 'cancelled') return;
          showToast(
            mode === 'shared'
              ? `Shared pass image for "${eventTitle}"!`
              : mode === 'preview'
                ? 'Long-press the pass, tap Open Image, or take a screenshot.'
                : `Pass image ready for "${eventTitle}"!`,
            'success'
          );
        }, 'image/png');
      };
      qrImg.src = url;
    };

    const banner = ticket.event_id?.banner_url;
    if (banner && !isPresetCover(banner) && /^https:\/\//i.test(banner)) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => renderCanvas(img);
      img.onerror = () => renderCanvas(null);
      img.src = banner;
    } else {
      renderCanvas(null);
    }
  };

  const renderCoverPicker = (value, onChange) => (
    <div className="field">
      <label>Event Cover (Presets = 0 DB Bloat)</label>
      <div className="preset-grid">
        {COVER_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`preset-chip ${p.cls} ${value === p.id ? 'active' : ''}`}
            onClick={() => onChange(p.id)}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
        <input
          className="input"
          style={{ flex: '1 1 200px' }}
          placeholder="Or paste https:// image URL..."
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        {CLOUD_NAME && CLOUD_PRESET && (
          <label className="btn btn-sm" style={{ display: 'inline-flex', alignItems: 'center' }}>
            {uploadingCover ? 'Uploading...' : 'Upload Photo'}
            <input
              type="file"
              accept="image/*"
              hidden
              disabled={uploadingCover}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                setUploadingCover(true);
                try {
                  const uploadedUrl = await compressAndUploadCover(file, (m) => showToast(m, 'info'));
                  onChange(uploadedUrl);
                  showToast('Cover photo attached!', 'success');
                } catch (err) {
                  showToast(err.message, 'error');
                } finally {
                  setUploadingCover(false);
                  e.target.value = '';
                }
              }}
            />
          </label>
        )}
      </div>
    </div>
  );

  const claimedEventIds = new Set(
    myTickets
      .map((t) => (typeof t.event_id === 'string' ? t.event_id : t.event_id?._id))
      .filter(Boolean)
  );

  const myHostedEvents = user
    ? events.filter((ev) => ev.host_uid === user.pi_uid)
    : [];

  const displayedEvents = events
    .filter((ev) => {
      if (focusedSlug && ev.slug !== focusedSlug) return false;
      if (typeFilter === 'free' && ev.ticket_type !== 'free') return false;
      if (typeFilter === 'paid' && ev.ticket_type === 'free') return false;
      if (typeFilter === 'mine' && ev.host_uid !== user?.pi_uid) return false;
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
      {/* Floating Auto-Dismiss Toast */}
      {toast && (
        <div
          className={`toast toast-${toast.type}`}
          onClick={() => setToast(null)}
          role="status"
        >
          <span>{toast.msg}</span>
          <span className="toast-close">×</span>
        </div>
      )}

      {/* Custom Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="modal-backdrop" onClick={() => !deleting && setDeleteTarget(null)}>
          <div className="modal-pass-card modal-danger" onClick={(e) => e.stopPropagation()}>
            <span className="tag tag-hot">CONFIRM DELETE</span>
            <h2 style={{ margin: '12px 0 6px', fontSize: '1.3rem' }}>
              Delete "{deleteTarget.title}"?
            </h2>
            <p className="event-desc" style={{ marginBottom: 18 }}>
              This permanently removes the event and clears all issued passes for it.
            </p>
            <div style={{ display: 'flex', gap: 10 }}>
              <button
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                className="btn"
                style={{ flex: 1 }}
              >
                Cancel
              </button>
              <button
                onClick={confirmDeleteEvent}
                disabled={deleting}
                className="btn btn-danger"
                style={{ flex: 1 }}
              >
                {deleting ? 'Deleting...' : 'Yes, Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Event Modal */}
      {editTarget && (
        <div className="modal-backdrop" onClick={() => !savingEdit && setEditTarget(null)}>
          <div className="modal-pass-card" style={{ textAlign: 'left', maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <span className="tag tag-purple">EDIT EVENT</span>
              <button onClick={() => setEditTarget(null)} className="btn btn-sm">×</button>
            </div>
            <form onSubmit={handleSaveEdit} style={{ display: 'grid', gap: 10 }}>
              <div className="field">
                <label>Title</label>
                <input
                  className="input"
                  value={editForm.title}
                  onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
                  required
                />
              </div>
              <div className="field">
                <label>Description</label>
                <textarea
                  className="input"
                  rows={2}
                  value={editForm.description}
                  onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                />
              </div>
              {renderCoverPicker(editForm.banner_url, (val) =>
                setEditForm((prev) => ({ ...prev, banner_url: val }))
              )}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div className="field">
                  <label>Location</label>
                  <input
                    className="input"
                    value={editForm.location}
                    onChange={(e) => setEditForm({ ...editForm, location: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label>When</label>
                  <input
                    className="input"
                    type="datetime-local"
                    value={editForm.start_time}
                    onChange={(e) => setEditForm({ ...editForm, start_time: e.target.value })}
                  />
                </div>
              </div>
              <div className="field">
                <label>Max Capacity (min {editTarget.tickets_claimed})</label>
                <input
                  className="input"
                  type="number"
                  min={Math.max(1, editTarget.tickets_claimed)}
                  value={editForm.max_capacity}
                  onChange={(e) => setEditForm({ ...editForm, max_capacity: e.target.value })}
                  required
                />
              </div>
              <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
                <button type="button" onClick={() => setEditTarget(null)} className="btn" style={{ flex: 1 }}>
                  Cancel
                </button>
                <button type="submit" disabled={savingEdit} className="btn btn-purple" style={{ flex: 1 }}>
                  {savingEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Fullscreen QR Pass Modal */}
      {fullscreenPass && (
        <div className="modal-backdrop" onClick={() => setFullscreenPass(null)}>
          <div className="modal-pass-card" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <span className="tag tag-purple">π PROOF GATE PASS</span>
              <span className={`tag ${fullscreenPass.status === 'checked_in' ? 'tag-gold' : ''}`}>
                {fullscreenPass.status === 'checked_in' ? 'USED' : 'READY TO SCAN'}
              </span>
            </div>

            <div className="ticket-art-strip">
              {fullscreenPass.event_id?.banner_url && !isPresetCover(fullscreenPass.event_id.banner_url) ? (
                <img src={fullscreenPass.event_id.banner_url} alt="" className="ticket-art-img" />
              ) : (
                <div className={`cover-banner-img ${presetClass(fullscreenPass.event_id?.banner_url)}`} style={{ opacity: 0.35 }} />
              )}
              <div className="ticket-art-tint" />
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

      {/* Pi Browser Long-Press Save Pass Image Modal */}
      {savedImageModal && (
        <div className="modal-backdrop" onClick={closeSavedImageModal}>
          <div className="modal-pass-card" onClick={(e) => e.stopPropagation()}>
            <span className="tag tag-gold">SAVE PASS IMAGE</span>
            <h3 style={{ margin: '10px 0 6px' }}>{savedImageModal.title}</h3>
            <p className="event-desc" style={{ marginBottom: 12 }}>
              Press and hold the pass below to save it to your gallery in Pi Browser.
            </p>
            <img
              src={savedImageModal.previewUrl}
              alt={savedImageModal.filename}
              className="save-pass-preview-img"
            />
            <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
              {savedImageModal.blob && navigator.clipboard && window.ClipboardItem && (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.write([
                        new ClipboardItem({ 'image/png': savedImageModal.blob })
                      ]);
                      showToast('Pass image copied to clipboard!', 'success');
                    } catch {
                      showToast('Pi Browser blocked image copy — tap Open Image or take a screenshot to save.', 'info');
                    }
                  }}
                  className="btn btn-gold"
                  style={{ flex: 1 }}
                >
                  Copy Image
                </button>
              )}
              <a
                href={savedImageModal.previewUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  const opened = window.open(savedImageModal.previewUrl, '_blank', 'noopener,noreferrer');
                  if (!opened) {
                    e.preventDefault();
                    showToast('Pi Browser blocked opening a new tab — take a screenshot of the pass above to save it.', 'info');
                  } else {
                    e.preventDefault();
                  }
                }}
                className="btn btn-purple"
                style={{ flex: 1 }}
              >
                Open Image
              </a>
            </div>
            <button onClick={closeSavedImageModal} className="btn btn-dark" style={{ width: '100%' }}>
              Done
            </button>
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
            <div className="user-chip-meta">
              VERIFIED • {user.pi_uid.slice(0, 10)}...
            </div>
          </div>
        ) : (
          <button onClick={handlePiLogin} className="btn btn-gold">
            Sign in with Pi
          </button>
        )}
      </header>

      <div className="hero-strip">
        1 KYC-Verified Pioneer = 1 Pass • Zero Bots • Instant Pi Settlement
      </div>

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
                {user && (
                  <button
                    onClick={() => setTypeFilter('mine')}
                    className={`btn btn-sm ${typeFilter === 'mine' ? 'btn-dark' : ''}`}
                  >
                    Hosted by Me ({myHostedEvents.length})
                  </button>
                )}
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

          {loadingEvents ? (
            <div className="panel">
              <p style={{ margin: 0, fontWeight: 700 }}>Loading live events...</p>
            </div>
          ) : displayedEvents.length === 0 ? (
            <div className="panel">
              <p style={{ margin: 0, fontWeight: 700 }}>
                Nothing matches this view yet. Hit <strong>Host Event</strong> to spin up a new gathering!
              </p>
            </div>
          ) : (
            displayedEvents.map((ev) => {
              const soldOut = ev.tickets_claimed >= ev.max_capacity;
              const ended = isEventEnded(ev.start_time);
              const isPaidOrDeposit = ev.ticket_type !== 'free';
              const isHost = user?.pi_uid === ev.host_uid;
              const alreadyClaimed = user && claimedEventIds.has(ev._id);
              const pct = Math.min(100, Math.round((ev.tickets_claimed / Math.max(1, ev.max_capacity)) * 100));
              const isHot = !soldOut && !ended && pct >= 80;
              const icon = ev.ticket_type === 'free' ? '🎟️' : ev.ticket_type === 'paid' ? '⚡' : '🔒';
              const ribbonClass =
                ev.ticket_type === 'free'
                  ? 'ribbon-purple'
                  : ev.ticket_type === 'paid'
                    ? 'ribbon-gold'
                    : 'ribbon-dark';

              return (
                <article
                  key={ev._id}
                  className={`event-card ${ribbonClass} ${isPaidOrDeposit ? 'variant-gold' : ''}`}
                >
                  <div className={`cover-banner ${isPresetCover(ev.banner_url) ? presetClass(ev.banner_url) : ''}`}>
                    {!isPresetCover(ev.banner_url) && ev.banner_url && (
                      <img src={ev.banner_url} alt={ev.title} className="cover-banner-img" loading="lazy" />
                    )}
                    <div className="cover-banner-fade" />
                    <span className="cover-banner-label">{ev.location || 'Pi Network'}</span>
                  </div>

                  <div className="event-top">
                    <div style={{ flex: 1 }}>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <span className={`tag ${isPaidOrDeposit ? 'tag-gold' : 'tag-purple'}`}>
                          {icon}{' '}
                          {ev.ticket_type === 'free'
                            ? 'FREE · 1 HUMAN = 1 PASS'
                            : `${ev.ticket_type.toUpperCase()} · ${ev.price_pi} π`}
                        </span>
                        <span className="tag">
                          {soldOut ? 'FULL HOUSE' : `${Math.max(0, ev.max_capacity - ev.tickets_claimed)} SPOTS LEFT`}
                        </span>
                        {ended && <span className="tag tag-dark">ENDED</span>}
                        {isHot && <span className="tag tag-hot">SELLING FAST</span>}
                        {isHost && <span className="tag tag-dark">YOUR EVENT</span>}
                        {alreadyClaimed && <span className="tag tag-ok">CLAIMED ✓</span>}
                      </div>

                      <h2 className="event-title">{ev.title}</h2>
                      {ev.description && <p className="event-desc">{ev.description}</p>}
                    </div>

                    <div className="event-actions">
                      {alreadyClaimed ? (
                        <button
                          onClick={() => setActiveTab('tickets')}
                          className="btn btn-dark"
                        >
                          View Pass ✓
                        </button>
                      ) : soldOut ? (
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
                      {isHost && (
                        <>
                          <button
                            onClick={() => openEditModal(ev)}
                            className="btn btn-sm"
                          >
                            Edit
                          </button>
                          <button
                            onClick={() => setDeleteTarget(ev)}
                            className="btn btn-sm btn-danger"
                          >
                            Delete
                          </button>
                        </>
                      )}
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
                        className={`cap-fill ${isHot ? 'hot' : isPaidOrDeposit ? 'gold' : ''}`}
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
                      <span className="meta-value">{formatEventTime(ev.start_time)}</span>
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

            {renderCoverPicker(bannerUrl, setBannerUrl)}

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
                  type="datetime-local"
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

            <button type="submit" className="btn btn-purple" disabled={uploadingCover}>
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
                  <div className="ticket-art-strip">
                    {t.event_id?.banner_url && !isPresetCover(t.event_id.banner_url) ? (
                      <img src={t.event_id.banner_url} alt="" className="ticket-art-img" />
                    ) : (
                      <div className={`cover-banner-img ${presetClass(t.event_id?.banner_url)}`} style={{ opacity: 0.35 }} />
                    )}
                    <div className="ticket-art-tint" />
                  </div>

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                    <span className={`tag ${t.status === 'checked_in' ? 'tag-gold' : 'tag-purple'}`}>
                      {t.status === 'checked_in' ? 'USED AT DOOR' : 'VALID PASS'}
                    </span>
                    <span className="tag">@{t.attendee_username}</span>
                  </div>

                  <h3 style={{ margin: '0 0 6px', fontSize: '1.25rem' }}>
                    {t.event_id?.title || 'Verified Event Pass'}
                  </h3>
                  <p className="event-desc" style={{ marginBottom: 12 }}>
                    {t.event_id?.location || 'Pi Network'} • {formatEventTime(t.event_id?.start_time)}
                  </p>

                  <code className="secret-code">{t.qr_secret}</code>

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
                    <button onClick={() => setFullscreenPass(t)} className="btn btn-purple btn-sm">
                      Fullscreen QR
                    </button>
                    <button onClick={() => downloadTicketPng(t)} className="btn btn-gold btn-sm">
                      Download PNG
                    </button>
                    <button onClick={() => copySecret(t.qr_secret)} className="btn btn-sm">
                      Copy Code
                    </button>
                  </div>
                </div>

                <div className="ticket-stub-divider">
                  <div className="qr-box" onClick={() => setFullscreenPass(t)} title="Tap to enlarge" style={{ cursor: 'pointer' }}>
                    <QRCodeSVG id={`qr-svg-${t._id}`} value={t.qr_secret} size={132} />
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
            <h2 style={{ marginTop: 0, marginBottom: 6 }}>Door Check-In Scanner</h2>
            <p className="event-desc" style={{ marginBottom: 14 }}>
              Scan a guest's QR pass or paste the secret code below. Duplicate scans are automatically rejected.
            </p>

            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
              <button onClick={handleStartCamera} className={`btn ${cameraActive ? 'btn-danger' : 'btn-purple'}`}>
                {cameraActive ? 'Stop Camera' : 'Scan QR with Camera'}
              </button>
            </div>

            {cameraActive && (
              <div className="scanner-box">
                <div id={SCANNER_ELEMENT_ID} className="scanner-viewport" />
              </div>
            )}

            <div className="scanner-or">OR PASTE PASS SECRET</div>

            <form onSubmit={handleCheckin} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input
                className="input"
                style={{ flex: '1 1 240px' }}
                placeholder="Paste pass secret code..."
                value={qrInput}
                onChange={(e) => setQrInput(e.target.value)}
              />
              <button type="submit" className="btn btn-gold">
                Verify Pass
              </button>
            </form>

            {checkinResult && (
              <div
                className={`status-bar ${checkinResult.ok ? 'ok-bar' : 'err-bar'}`}
                style={{ marginTop: 14, marginBottom: 0 }}
              >
                {checkinResult.ok
                  ? `CHECKED IN: @${checkinResult.data.attendee} (${checkinResult.data.ticket_type})`
                  : checkinResult.error}
              </div>
            )}
          </div>

          <div className="panel">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
              <h2 style={{ margin: 0 }}>Host Guest Roster</h2>
              {rosterData?.attendees?.length > 0 && (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button onClick={copyRosterCsv} className="btn btn-sm">
                    Copy CSV
                  </button>
                  <button onClick={exportRosterCsv} className="btn btn-sm btn-gold">
                    Export CSV
                  </button>
                </div>
              )}
            </div>

            {!user ? (
              <p className="event-desc" style={{ margin: 0 }}>Sign in with Pi to manage your hosted events.</p>
            ) : myHostedEvents.length === 0 ? (
              <p className="event-desc" style={{ margin: 0 }}>You haven't hosted any events yet.</p>
            ) : (
              <>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
                  {myHostedEvents.map((ev) => (
                    <button
                      key={ev._id}
                      onClick={() => loadHostRoster(ev._id)}
                      className={`btn btn-sm ${selectedHostEventId === ev._id ? 'btn-purple' : ''}`}
                    >
                      {ev.title}
                    </button>
                  ))}
                </div>

                {loadingRoster ? (
                  <p style={{ margin: 0, fontWeight: 700 }}>Loading guest roster...</p>
                ) : rosterData ? (
                  <div>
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
                        <span className="meta-label">Pending / No-Show</span>
                        <span className="meta-value">{rosterData.stats.pending_or_noshow}</span>
                      </div>
                    </div>

                    {rosterData.attendees.length === 0 ? (
                      <p className="event-desc" style={{ marginTop: 14 }}>No passes claimed yet for this event.</p>
                    ) : (
                      <>
                        <input
                          className="input"
                          style={{ marginTop: 12 }}
                          placeholder="Search roster by @username or UID..."
                          value={rosterSearch}
                          onChange={(e) => setRosterSearch(e.target.value)}
                        />
                        <div className="roster-list">
                          {rosterData.attendees
                            .filter((a) => {
                              if (!rosterSearch.trim()) return true;
                              const q = rosterSearch.toLowerCase();
                              return (
                                a.attendee_username?.toLowerCase().includes(q) ||
                                a.attendee_uid?.toLowerCase().includes(q)
                              );
                            })
                            .map((a) => {
                              const isDeposit = rosterData.event?.ticket_type === 'deposit';
                              const checkedIn = a.status === 'checked_in';
                              return (
                                <div key={a._id} className="roster-row">
                                  <div>
                                    <strong>@{a.attendee_username}</strong>
                                    {a.checked_in_at && (
                                      <div style={{ fontSize: '0.74rem', color: '#475569' }}>
                                        Scanned: {new Date(a.checked_in_at).toLocaleString()}
                                      </div>
                                    )}
                                  </div>
                                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                                    <span className={`tag ${checkedIn ? 'tag-gold' : 'tag-purple'}`}>
                                      {checkedIn ? 'CHECKED IN' : 'NOT SCANNED'}
                                    </span>
                                    {isDeposit && (
                                      <span className={`tag ${checkedIn ? 'tag-dark' : 'tag-hot'}`}>
                                        {checkedIn ? 'REFUND ELIGIBLE' : 'DEPOSIT HELD / NO-SHOW'}
                                      </span>
                                    )}
                                    {!checkedIn && (
                                      <button
                                        onClick={() => handleManualCheckin(a._id)}
                                        className="btn btn-sm btn-gold"
                                      >
                                        Check In
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                        </div>
                      </>
                    )}
                  </div>
                ) : (
                  <p className="event-desc" style={{ margin: 0 }}>Select one of your events above to view attendees.</p>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}