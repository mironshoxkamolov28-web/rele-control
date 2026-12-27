import React, { useState, useEffect, useRef, useMemo } from 'react';
import QRCode from 'qrcode';
import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';
import { fetchMexaniklar } from './txk/mexaniklarFetch.js';
import { supabase, toRelay, fromRelay } from './supabase.js';
import { LANGS, createTranslator, formatMonth } from './i18n.js';
import {
  ADMIN_AUTH_EMAIL, getPublicUrl, qrUrl, registerPdfFont, normalizeRelayName,
  getRelayStatusFromDate, statusConfig, csvEscape, parseCSV, downloadTextFile,
  CSV_FIELD_I18N_KEYS, CSV_HEADER_TO_FIELD, navItems, RELAY_DIFF_FIELDS, buildRelayDiff,
  fetchAllRows,
} from './relayHelpers.js';
import { ConfirmModal, AppSidebar, ToastContainer, MobileBottomNav, LanguageToggle, ThemeToggle, OfflineBanner } from './components';
import {
  getLocalData, setLocalData, addToPendingQueue, createTempId, isTempId,
  applyLocalInsert, applyLocalUpdate, applyLocalDelete, replaceTempId,
  persistRelays, persistStations, persistUchastkalar, persistMexaniklar,
  encodePassword,
} from './offlineStore.js';
import { startAutoSync, stopAutoSync, syncPendingQueue, isOnline, onSyncComplete, insertRelayOnce, insertRelaysOnce, stableClientId, newClientId } from './syncManager.js';

// Pages
import LoadingScreen from './pages/LoadingScreen.jsx';
import PublicRelayPage from './pages/PublicRelayPage.jsx';
import LoginPage from './pages/LoginPage.jsx';
import MexanikPage from './pages/MexanikPage.jsx';
import DashboardPage from './pages/DashboardPage.jsx';
import StationDetailView from './pages/StationDetailView.jsx';
import RelaysPage from './pages/RelaysPage.jsx';
import AddRelayPage from './pages/AddRelayPage.jsx';
import StationsPage from './pages/StationsPage.jsx';
import AddStationPage from './pages/AddStationPage.jsx';
import MonthlyPlanPage from './pages/MonthlyPlanPage.jsx';
import UchastkalarPage from './pages/UchastkalarPage.jsx';
import AddUchastkaPage from './pages/AddUchastkaPage.jsx';
import MexaniklarPage from './pages/MexaniklarPage.jsx';
import AddMexanikPage from './pages/AddMexanikPage.jsx';
import ActivityLogPage from './pages/ActivityLogPage.jsx';
import SettingsPage from './pages/SettingsPage.jsx';
import HelpPage from './pages/HelpPage.jsx';

// Modals
import EditRelayModal from './modals/EditRelayModal.jsx';
import BulkEditModal from './modals/BulkEditModal.jsx';
import ImportModal from './modals/ImportModal.jsx';
import EditStationModal from './modals/EditStationModal.jsx';
import EditUchastkaModal from './modals/EditUchastkaModal.jsx';
import EditMexanikModal from './modals/EditMexanikModal.jsx';
import QrPreviewModal from './modals/QrPreviewModal.jsx';
import GlobalSearchModal from './modals/GlobalSearchModal.jsx';
import { MexanikStatsPanel } from './components';
// TXK (plan-grafik, topshiriqlar, kuzatuvchi)
import PlanGrafikPage from './txk/PlanGrafikPage.jsx';
import StatsPage from './txk/StatsPage.jsx';
import ObserverPage from './txk/ObserverPage.jsx';
import ObserversCard from './txk/ObserversCard.jsx';
import { mexanikLogin, observerLogin, txkLogout, transferLeave } from './txk/api.js';
import RelayTypesPage from './txk/RelayTypesPage.jsx';
import { fetchRelayTypes, buildTypeIndex, resolveType, canonRaw, saveRelayType } from './txk/relayTypes.js';

export default function RelayDashboard() {
  // ── Data ─────────────────────────────────────────────────────────────────
  const [stations, setStations] = useState(() => getLocalData('stations') || []);
  const [relays, setRelays] = useState(() => {
    // offlineStore'dan oladi (rc_offline_relays), eski kesh bilan ham moslik
    const offline = getLocalData('relays');
    if (offline) return offline;
    try {
      const cached = localStorage.getItem('rc_relays_cache');
      return cached ? JSON.parse(cached) : [];
    } catch { return []; }
  });
  const [loading, setLoading] = useState(true);
  const [publicRelay, setPublicRelay] = useState(null);
  const [publicRelayLoading, setPublicRelayLoading] = useState(
    () => /^\/relay\/\d+$/.test(window.location.pathname)
  );
  const [publicRelayNotFound, setPublicRelayNotFound] = useState(false);
  const [uchastkalar, setUchastkalar] = useState(() => getLocalData('uchastkalar') || []);
  const [mexaniklar, setMexaniklar] = useState(() => getLocalData('mexaniklar') || []);
  // Rele turlari ma'lumotnomasi (nom maslahati va kartalar uchun)
  const [relayTypes, setRelayTypes] = useState(() => { try { return JSON.parse(localStorage.getItem('rc_relay_types') || '[]'); } catch { return []; } });
  const reloadRelayTypes = async () => {
    try { const rows = await fetchRelayTypes(); setRelayTypes(rows); try { localStorage.setItem('rc_relay_types', JSON.stringify(rows)); } catch {} } catch {}
  };
  useEffect(() => { reloadRelayTypes(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Internet holati
  const [online, setOnline] = useState(() => isOnline());

  // ── Auth ──────────────────────────────────────────────────────────────────
  const [auth, setAuth] = useState(() => {
    try {
      const saved = localStorage.getItem('rc_auth');
      return saved ? JSON.parse(saved) : null;
    } catch { return null; }
  });
  const [loginStation, setLoginStation] = useState('admin');
  const [loginUsername, setLoginUsername] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);

  // ── UI ────────────────────────────────────────────────────────────────────
  const [theme, setTheme] = useState(() => {
    try { return localStorage.getItem('rc_theme') || 'light'; } catch { return 'light'; }
  });
  const [lang, setLang] = useState(() => {
    try { return localStorage.getItem('rc_lang') || 'uz'; } catch { return 'uz'; }
  });
  const t = useMemo(() => createTranslator(lang), [lang]);
  const [activeNav, setActiveNav] = useState(() => {
    try { return localStorage.getItem('rc_active_nav') || 'dashboard'; } catch { return 'dashboard'; }
  });
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [toasts, setToasts] = useState([]);
  const toastTimersRef = useRef({});

  // ── Relay list UI ─────────────────────────────────────────────────────────
  const [searchQuery, setSearchQuery] = useState('');
  const [filterStatus, setFilterStatus] = useState('all');
  const [adminFilterStation, setAdminFilterStation] = useState('all');
  const [relayPage, setRelayPage] = useState(1);
  const [relayPageSize, setRelayPageSize] = useState(20);
  const [selectedRelayIds, setSelectedRelayIds] = useState([]);

  // ── Editing state ─────────────────────────────────────────────────────────
  const [selectedRelay, setSelectedRelay] = useState(null);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [bulkEdit, setBulkEdit] = useState({
    applyStation: false, stationId: '',
    applyNextCheck: false, nextCheck: '',
    applyLastCheck: false, lastCheck: '',
    applyStativ: false, stativ: '',
    applyNote: false, note: '',
  });
  const [newRelay, setNewRelay] = useState({
    stationId: '', name: '', num: '', stativ: '', lastCheck: '', nextCheck: '', note: '',
  });
  const [newStation, setNewStation] = useState({ name: '', username: '', password: '', uchastkaId: '' });
  const [editingStation, setEditingStation] = useState(null);
  const [deleteStationId, setDeleteStationId] = useState(null);
  const [stationFormError, setStationFormError] = useState('');
  const [newUchastka, setNewUchastka] = useState({ name: '' });
  const [editingUchastka, setEditingUchastka] = useState(null);
  const [deleteUchastkaId, setDeleteUchastkaId] = useState(null);
  const [uchastkaFormError, setUchastkaFormError] = useState('');
  const [newMexanik, setNewMexanik] = useState({ name: '', username: '', password: '', lavozim: '', on_leave: false, sex: 'kip-smb' });
  const [editingMexanik, setEditingMexanik] = useState(null);
  const [deleteMexanikId, setDeleteMexanikId] = useState(null);
  const [mexanikFormError, setMexanikFormError] = useState('');
  const [qrPreviewRelay, setQrPreviewRelay] = useState(null);

  // ── Search state ──────────────────────────────────────────────────────────
  const [mexanikSearch, setMexanikSearch] = useState('');
  const [uchastkaSearch, setUchastkaSearch] = useState('');
  const [monthlyPlanSearch, setMonthlyPlanSearch] = useState('');
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [globalSearchQuery, setGlobalSearchQuery] = useState('');

  // ── Detail views ──────────────────────────────────────────────────────────
  const [viewStation, setViewStation] = useState(null);
  const [viewStationNameFilter, setViewStationNameFilter] = useState(null);
  const [viewMexanik, setViewMexanik] = useState(null);
  const [viewMexanikMonth, setViewMexanikMonth] = useState(null);

  // ── Import ────────────────────────────────────────────────────────────────
  const [importPreview, setImportPreview] = useState(null);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const importFileInputRef = useRef(null);

  // ── Activity log ──────────────────────────────────────────────────────────
  const [activityLog, setActivityLog] = useState([]);
  const [activityLogLoading, setActivityLogLoading] = useState(false);

  // ── Settings ──────────────────────────────────────────────────────────────
  const [publicUrl, setPublicUrl] = useState(() => {
    try { return localStorage.getItem('rc_public_url') || ''; } catch { return ''; }
  });
  const [publicUrlInput, setPublicUrlInput] = useState(publicUrl);
  const [addingRelay, setAddingRelay] = useState(false);
  const [importing, setImporting] = useState(false);
  const addClientIdRef = useRef(null);

  // ── Effects ───────────────────────────────────────────────────────────────
  useEffect(() => {
    const m = window.location.pathname.match(/^\/relay\/(\d+)$/);
    if (!m) return;
    const id = parseInt(m[1], 10);
    setPublicRelayLoading(true);
    const fetchRelay = (rid) => supabase.from('relays').select('*, stations!station_id(name)').eq('id', rid).maybeSingle();
    (async () => {
      let { data } = await fetchRelay(id);
      if (!data) {
        // Takroriy nusxa o'chirilgan bo'lsa — uning QR'i qoldirilgan relega olib boradi
        const { data: target } = await supabase.rpc('relay_redirect_target', { p_id: id });
        if (target) {
          ({ data } = await fetchRelay(target));
          if (data) { try { window.history.replaceState(null, '', `/relay/${target}`); } catch {} }
        }
      }
      if (data) {
        const relay = toRelay(data);
        relay.stationName = data.stations?.name || relay.stationId;
        setPublicRelay({ ...relay, status: getRelayStatusFromDate(relay.nextCheck) });
      } else {
        setPublicRelayNotFound(true);
      }
      setPublicRelayLoading(false);
    })().catch(() => {
      setPublicRelayNotFound(true);
      setPublicRelayLoading(false);
    });
  }, []);

  useEffect(() => {
    const isPublicPage = /^\/relay\/\d+$/.test(window.location.pathname);
    if (isPublicPage) { setLoading(false); return; }

    // Internet yo'q bo'lsa — local keshdan yuklaymiz va darhol ko'rsatamiz
    if (!navigator.onLine) {
      setLoading(false);
      return;
    }

    // Faqat kerakli ustunlar — tarmoq yukini kamaytiradi
    const RELAY_COLS = 'id,station_id,name,num,stativ,last_check,next_check,note,object,manzil,joylashuv';

    // 1-qadam: kichik jadvallar + birinchi 500 relay parallel yuklanadi
    Promise.all([
      supabase.from('stations').select('id,name,username,uchastka_id'),
      supabase.from('relays').select(RELAY_COLS).range(0, 499),
      supabase.from('uchastkalar').select('*'),
      fetchMexaniklar(),
    ]).then(([{ data: stationsData }, { data: firstRelays }, { data: uchastkalarData }, { data: mexaniklarData }]) => {
      if (stationsData) {
        setStations(stationsData);
        persistStations(stationsData);
        const firstStation = stationsData.find((s) => s.id !== 'admin');
        if (firstStation) setNewRelay((r) => ({ ...r, stationId: firstStation.id }));
      }
      if (firstRelays) {
        const mapped = firstRelays.map(toRelay);
        setRelays(mapped);
        persistRelays(mapped);
      }
      if (uchastkalarData) {
        setUchastkalar(uchastkalarData);
        persistUchastkalar(uchastkalarData);
      }
      if (mexaniklarData) {
        setMexaniklar(mexaniklarData);
        persistMexaniklar(mexaniklarData);
      }
      setLoading(false); // ← foydalanuvchi darhol ko'radi

      // 2-qadam: 500 dan ortiq bo'lsa qolganlarini orqa fonda yuklaymiz
      if (firstRelays && firstRelays.length === 500) {
        fetchAllRows(supabase, 'relays', RELAY_COLS).then(({ data: allRelays }) => {
          if (allRelays) {
            const mapped = allRelays.map(toRelay);
            setRelays(mapped);
            persistRelays(mapped);
          }
        });
      }
    }).catch(() => {
      // Tarmoq xatosi — local keshdan davom etamiz
      setLoading(false);
    });
  }, []);

  useEffect(() => {
    try { localStorage.setItem('rc_active_nav', activeNav); } catch {}
  }, [activeNav]);

  useEffect(() => { setViewStationNameFilter(null); }, [viewStation]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try { localStorage.setItem('rc_theme', theme); } catch {}
  }, [theme]);

  useEffect(() => {
    try { localStorage.setItem('rc_lang', lang); } catch {}
  }, [lang]);

  useEffect(() => {
    if (auth?.id !== 'admin') return;
    supabase.auth.getSession().then(({ data }) => {
      if (!data?.session) {
        setAuth(null);
        try { localStorage.removeItem('rc_auth'); localStorage.removeItem('rc_active_nav'); } catch {}
      }
    });
  }, []);

  useEffect(() => {
    if (!isDirty) return;
    const handler = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty]);

  useEffect(() => {
    return () => { Object.values(toastTimersRef.current).forEach(clearTimeout); };
  }, []);

  // ── Online/Offline kuzatish va auto-sync ──────────────────────────────────
  useEffect(() => {
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    startAutoSync();
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      stopAutoSync();
    };
  }, []);

  // Sync tugaganda: 1) online holatni yangilaymiz 2) temp ID'larni almashtiramiz
  useEffect(() => {
    const unsub = onSyncComplete(({ tempIdMap }) => {
      setOnline(isOnline()); // syncManager ping natijasiga moslaymiz
      if (!tempIdMap || Object.keys(tempIdMap).length === 0) return;
      setRelays((cur) => cur.map((r) => isTempId(r.id) && tempIdMap[r.id] ? { ...r, id: tempIdMap[r.id] } : r));
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (auth?.id !== 'admin') return;
    const handler = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault(); setGlobalSearchOpen(true);
      } else if (e.key === 'Escape') {
        setGlobalSearchOpen(false);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [auth]);

  useEffect(() => {
    setRelayPage(1); setSelectedRelayIds([]);
  }, [searchQuery, filterStatus, adminFilterStation, relayPageSize]);

  useEffect(() => {
    const adminOnlyNav = ['stations', 'settings', 'add-relay', 'add-station', 'uchastkalar', 'add-uchastka', 'mexaniklar', 'add-mexanik', 'monthly-plan', 'plan-grafik', 'stats', 'relay-types', 'activity-log'];
    if (auth && auth.id !== 'admin' && adminOnlyNav.includes(activeNav)) setActiveNav('dashboard');
  }, [auth]);

  useEffect(() => {
    if (auth?.isMexanik) setViewMexanik(auth.id);
  }, [auth]);

  useEffect(() => {
    if (activeNav !== 'activity-log' || auth?.id !== 'admin') return;
    setActivityLogLoading(true);
    supabase.from('activity_log').select('*').order('created_at', { ascending: false }).limit(200)
      .then(({ data }) => { setActivityLog(data || []); setActivityLogLoading(false); });
  }, [activeNav, auth]);

  // ── History API (telefon "Orqaga" tugmasi) ─────────────────────────────
  const isPopstateRef = useRef(false);
  const prevModalOpenRef = useRef(false);

  // Push history entry only when navigation state changes (not popstate-triggered)
  useEffect(() => {
    if (isPopstateRef.current) { isPopstateRef.current = false; return; }
    const state = { nav: activeNav, vs: viewStation || null, vm: viewMexanik || null };
    window.history.pushState(state, '');
  }, [activeNav, viewStation, viewMexanik]);

  // Push history entry only on the TRANSITION from closed → open for any modal
  useEffect(() => {
    const anyModalOpen = !!(selectedRelay || bulkEditOpen || editingStation || editingUchastka || editingMexanik || importModalOpen || qrPreviewRelay || globalSearchOpen || deleteStationId || deleteUchastkaId || deleteMexanikId);
    if (anyModalOpen && !prevModalOpenRef.current) {
      window.history.pushState({ modal: true }, '');
    }
    prevModalOpenRef.current = anyModalOpen;
  }, [selectedRelay, bulkEditOpen, editingStation, editingUchastka, editingMexanik, importModalOpen, qrPreviewRelay, globalSearchOpen, deleteStationId, deleteUchastkaId, deleteMexanikId]);

  // Set initial history state once on mount
  useEffect(() => {
    window.history.replaceState({ nav: activeNav, vs: viewStation || null, vm: viewMexanik || null }, '');
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Handle back button
  useEffect(() => {
    const handlePopState = () => {
      // 1. Close any open modal first
      if (globalSearchOpen) { setGlobalSearchOpen(false); window.history.pushState({ nav: activeNav }, ''); return; }
      if (selectedRelay) { setIsDirty(false); setSelectedRelay(null); window.history.pushState({ nav: activeNav }, ''); return; }
      if (bulkEditOpen) { setBulkEditOpen(false); window.history.pushState({ nav: activeNav }, ''); return; }
      if (editingStation) { setIsDirty(false); setEditingStation(null); window.history.pushState({ nav: activeNav }, ''); return; }
      if (editingUchastka) { setIsDirty(false); setEditingUchastka(null); window.history.pushState({ nav: activeNav }, ''); return; }
      if (editingMexanik) { setIsDirty(false); setEditingMexanik(null); window.history.pushState({ nav: activeNav }, ''); return; }
      if (importModalOpen) { setImportModalOpen(false); setImportPreview(null); window.history.pushState({ nav: activeNav }, ''); return; }
      if (qrPreviewRelay) { setQrPreviewRelay(null); window.history.pushState({ nav: activeNav }, ''); return; }
      if (deleteStationId) { setDeleteStationId(null); window.history.pushState({ nav: activeNav }, ''); return; }
      if (deleteUchastkaId) { setDeleteUchastkaId(null); window.history.pushState({ nav: activeNav }, ''); return; }
      if (deleteMexanikId) { setDeleteMexanikId(null); window.history.pushState({ nav: activeNav }, ''); return; }

      // 2. Close sidebar if open on mobile
      if (sidebarOpen) { setSidebarOpen(false); window.history.pushState({ nav: activeNav }, ''); return; }

      // 3. Go back from detail views
      if (viewMexanikMonth !== null) { setViewMexanikMonth(null); window.history.pushState({ nav: activeNav }, ''); return; }
      if (viewMexanik && !auth?.isMexanik) { setViewMexanik(null); window.history.pushState({ nav: activeNav }, ''); return; }
      if (viewStation) { setViewStation(null); window.history.pushState({ nav: activeNav }, ''); return; }

      // 4. Navigate back to dashboard from sub-pages
      if (activeNav !== 'dashboard') {
        isPopstateRef.current = true;
        setActiveNav('dashboard');
        window.history.pushState({ nav: 'dashboard' }, '');
        return;
      }

      // 5. Already on dashboard — push a new state to BLOCK the exit
      window.history.pushState({ nav: 'dashboard' }, '');
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [activeNav, viewStation, viewMexanik, viewMexanikMonth, sidebarOpen,
      selectedRelay, bulkEditOpen, editingStation, editingUchastka, editingMexanik,
      importModalOpen, qrPreviewRelay, globalSearchOpen,
      deleteStationId, deleteUchastkaId, deleteMexanikId, auth]);


  // ── Computed values ───────────────────────────────────────────────────────
  const toggleTheme = () => setTheme((cur) => (cur === 'dark' ? 'light' : 'dark'));
  const cycleLang = () => setLang((cur) => LANGS[(LANGS.indexOf(cur) + 1) % LANGS.length]);
  const confirmDiscard = () => !isDirty || window.confirm(t('common.unsavedChangesConfirm'));

  // ── Memoized computed values (har render qayta hisoblanmaydi) ─────────────

  // KIP SMB va VA GR ZAMENA stansiyalarida muddati kelayotgan/o'tgan relelar
  // dashboardda ko'rsatilmaydi — faqat yashil (aktiv) relelar ko'rinadi.
  const HIDDEN_STATION_KEYWORDS = ['kip', 'zamena'];
  const isHiddenStation = (stationId) => {
    const station = stations.find((s) => s.id === stationId);
    if (!station) return false;
    const nameLower = station.name.toLowerCase();
    return HIDDEN_STATION_KEYWORDS.some((kw) => nameLower.includes(kw));
  };

  const stationRelays = useMemo(() => relays
    .map((r) => ({ ...r, status: getRelayStatusFromDate(r.nextCheck) }))
    .filter((relay) => {
      // Stansiya filtri (admin yoki oddiy foydalanuvchi)
      const stationOk = auth?.id === 'admin'
        ? adminFilterStation === 'all' ? true : relay.stationId === adminFilterStation
        : relay.stationId === auth?.id;
      if (!stationOk) return false;
      // KIP/ZAMENA stansiyalarida faqat qizil va sariq relelarni yashirish
      if (isHiddenStation(relay.stationId) && (relay.status === 'red' || relay.status === 'yellow')) {
        return false;
      }
      return true;
    }),
  [relays, auth, adminFilterStation, stations]);

  const visibleRelays = useMemo(() => stationRelays
    .filter((r) => filterStatus === 'all' || r.status === filterStatus)
    .filter((r) => canonRaw(r.name).replace(/[-./]/g, '').includes(canonRaw(searchQuery).replace(/[-./]/g, '')) || r.num.includes(searchQuery))
    .sort((a, b) => {
      if (!a.nextCheck) return 1;
      if (!b.nextCheck) return -1;
      return new Date(a.nextCheck) - new Date(b.nextCheck);
    }),
  [stationRelays, filterStatus, searchQuery]);

  // Relelar sahifasidagi 3 ta katta raqam (stansiya filtri bo'yicha, holat/qidiruvdan oldin)
  const statusCounts = useMemo(() => {
    const c = { all: stationRelays.length, red: 0, yellow: 0, green: 0 };
    for (const r of stationRelays) c[r.status] = (c[r.status] || 0) + 1;
    return c;
  }, [stationRelays]);
  const relayPageCount = Math.max(1, Math.ceil(visibleRelays.length / relayPageSize));
  const pagedRelays = useMemo(() =>
    visibleRelays.slice((relayPage - 1) * relayPageSize, relayPage * relayPageSize),
  [visibleRelays, relayPage, relayPageSize]);

  const stats = useMemo(() => ({
    total: stationRelays.length,
    expired: stationRelays.filter((r) => r.status === 'red').length,
    warning: stationRelays.filter((r) => r.status === 'yellow').length,
    active: stationRelays.filter((r) => r.status === 'green').length,
  }), [stationRelays]);

  const globalNameCounts = useMemo(() => Object.values(
    stationRelays.reduce((acc, r) => {
      const key = normalizeRelayName(r.name) || '—';
      acc[key] = acc[key] || { name: key, count: 0 };
      acc[key].count += 1;
      return acc;
    }, {})
  ).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
  [stationRelays]);

  const visibleStations = useMemo(() =>
    auth?.id === 'admin'
      ? stations.filter((s) => s.id !== 'admin')
      : stations.filter((s) => s.id === auth?.id),
  [stations, auth]);

  const monthlyPlanByStation = useMemo(() => stations
    .filter((s) => s.id !== 'admin' && !isHiddenStation(s.id))
    .map((s) => ({
      station: s,
      relays: relays
        .filter((r) => r.stationId === s.id)
        .map((r) => ({ ...r, status: getRelayStatusFromDate(r.nextCheck) }))
        .filter((r) => r.status === 'yellow')
        .sort((a, b) => new Date(a.nextCheck) - new Date(b.nextCheck)),
    }))
    .filter((g) => g.relays.length > 0),
  [stations, relays]);

  const visibleMexaniklar = useMemo(() =>
    mexaniklar.filter((m) => m.name.toLowerCase().includes(mexanikSearch.toLowerCase())),
  [mexaniklar, mexanikSearch]);

  const visibleUchastkalar = useMemo(() =>
    uchastkalar.filter((u) => u.name.toLowerCase().includes(uchastkaSearch.toLowerCase())),
  [uchastkalar, uchastkaSearch]);

  const visibleMonthlyPlan = useMemo(() => monthlyPlanByStation
    .map((g) => {
      const q = monthlyPlanSearch.trim().toLowerCase();
      if (!q) return g;
      const stationMatches = g.station.name.toLowerCase().includes(q);
      const rs = stationMatches ? g.relays : g.relays.filter((r) => r.name.toLowerCase().includes(q) || r.num.includes(monthlyPlanSearch));
      return { ...g, relays: rs };
    })
    .filter((g) => g.relays.length > 0),
  [monthlyPlanByStation, monthlyPlanSearch]);

  const getStationName = useMemo(() => (id) => stations.find((s) => s.id === id)?.name || id, [stations]);
  const getUchastkaName = useMemo(() => (id) => uchastkalar.find((u) => u.id === id)?.name || '—', [uchastkalar]);

  const globalSearchResults = useMemo(() => {
    const q = globalSearchQuery.trim().toLowerCase();
    if (!q) return null;
    return {
      relays: relays.filter((r) => r.name.toLowerCase().includes(q) || r.num.toLowerCase().includes(q)).slice(0, 6),
      stations: stations.filter((s) => s.id !== 'admin' && s.name.toLowerCase().includes(q)).slice(0, 6),
      uchastkalar: uchastkalar.filter((u) => u.name.toLowerCase().includes(q)).slice(0, 6),
      mexaniklar: mexaniklar.filter((m) => m.name.toLowerCase().includes(q)).slice(0, 6),
    };
  }, [globalSearchQuery, relays, stations, uchastkalar, mexaniklar]);

  const importOkRows = importPreview && !importPreview.error ? importPreview.rows.filter((r) => r.name && r.num && r.stationId) : [];
  const importValidRows = importOkRows.filter((r) => !r.dupDb && !r.dupFile);
  const importSkipCount = importOkRows.length - importValidRows.length;
  const importInvalidCount = importPreview && !importPreview.error ? importPreview.rows.length - importOkRows.length : 0;
  const globalSearchHasResults = globalSearchResults && (
    globalSearchResults.relays.length || globalSearchResults.stations.length ||
    globalSearchResults.uchastkalar.length || globalSearchResults.mexaniklar.length
  );

  const viewStationData = viewStation ? stations.find((s) => s.id === viewStation) : null;
  const viewStationRelays = useMemo(() => relays
    .filter((r) => r.stationId === viewStation)
    .map((r) => ({ ...r, status: getRelayStatusFromDate(r.nextCheck) }))
    .sort((a, b) => {
      if (!a.nextCheck) return 1;
      if (!b.nextCheck) return -1;
      return new Date(a.nextCheck) - new Date(b.nextCheck);
    }),
  [relays, viewStation]);
  const viewStationStats = useMemo(() => ({
    total: viewStationRelays.length,
    expired: viewStationRelays.filter((r) => r.status === 'red').length,
    warning: viewStationRelays.filter((r) => r.status === 'yellow').length,
    active: viewStationRelays.filter((r) => r.status === 'green').length,
  }), [viewStationRelays]);
  const viewStationNameCounts = useMemo(() => Object.values(
    viewStationRelays.reduce((acc, r) => {
      const key = normalizeRelayName(r.name) || '—';
      acc[key] = acc[key] || { name: key, count: 0 };
      acc[key].count += 1;
      return acc;
    }, {})
  ).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
  [viewStationRelays]);
  const filteredViewStationRelays = useMemo(() =>
    viewStationNameFilter
      ? viewStationRelays.filter((r) => (normalizeRelayName(r.name) || '—') === viewStationNameFilter)
      : viewStationRelays,
  [viewStationRelays, viewStationNameFilter]);

  const viewMexanikData = viewMexanik ? mexaniklar.find((m) => m.id === viewMexanik) : null;
  const viewMexanikRelays = useMemo(() => viewMexanikData
    ? relays
        .filter((r) => (r.note || '').split(',').map((s) => s.trim()).includes(viewMexanikData.name))
        .map((r) => ({ ...r, status: getRelayStatusFromDate(r.nextCheck) }))
        .sort((a, b) => (b.lastCheck || '').localeCompare(a.lastCheck || ''))
    : [],
  [viewMexanikData, relays]);
  const viewMexanikMonthCounts = useMemo(() => Object.values(
    viewMexanikRelays.reduce((acc, r) => {
      const key = r.lastCheck ? r.lastCheck.slice(0, 7) : '';
      acc[key] = acc[key] || { month: key, count: 0 };
      acc[key].count += 1;
      return acc;
    }, {})
  ).sort((a, b) => b.month.localeCompare(a.month)),
  [viewMexanikRelays]);
  const thisMonthKey = new Date().toISOString().slice(0, 7);
  const viewMexanikThisMonthRelays = useMemo(() =>
    viewMexanikRelays.filter((r) => r.lastCheck && r.lastCheck.slice(0, 7) === thisMonthKey),
  [viewMexanikRelays, thisMonthKey]);
  const viewMexanikMonthRelays = useMemo(() => viewMexanikMonth !== null
    ? viewMexanikRelays.filter((r) => (r.lastCheck ? r.lastCheck.slice(0, 7) : '') === viewMexanikMonth)
    : [],
  [viewMexanikRelays, viewMexanikMonth]);

  const filteredNav = useMemo(() =>
    navItems.filter((item) => (item.adminOnly ? auth?.id === 'admin' : true)),
  [auth]);

  // ── Rele nomi: ma'lumotnoma bo'yicha to'g'rilash ──────────────────────────
  const relayTypeIndex = useMemo(() => buildTypeIndex(relayTypes), [relayTypes]);
  const relayTypeCounts = useMemo(() => { const c = {}; relays.forEach((r) => { c[r.name] = (c[r.name] || 0) + 1; }); return c; }, [relays]);
  /** To'g'ri nomni qaytaradi; ma'lumotnomada yo'q bo'lsa so'raydi (bekor qilinsa — null). */
  const confirmRelayName = async (raw) => {
    const { type, known } = resolveType(raw, relayTypeIndex);
    if (!type) return raw;
    if (known || !relayTypes.length) return type;
    if (!window.confirm(t('types.newConfirm', type))) return null;
    if (auth?.id === 'admin') {
      try { await saveRelayType({ type, aliases: [], roles: [], specs: [], period_years: null, period_auto: true }); reloadRelayTypes(); } catch {}
    }
    return type;
  };

  // ── Handlers ──────────────────────────────────────────────────────────────
  const logActivity = async (action, entityType, entityLabel, details) => {
    try {
      await supabase.from('activity_log').insert({
        actor_id: auth?.id || 'unknown',
        actor_name: auth?.name || 'unknown',
        action, entity_type: entityType, entity_label: entityLabel,
        details: details || null,
      });
    } catch {}
  };

  const pushToast = (message, type = 'info', duration = 4000) => {
    const toastId = `${Date.now()}-${Math.random()}`;
    toastTimersRef.current[toastId] = setTimeout(() => {
      delete toastTimersRef.current[toastId];
      setToasts((cur) => cur.filter((item) => item.id !== toastId));
    }, duration);
    setToasts((cur) => [...cur, {
      id: toastId, message, type,
      onClose: () => {
        clearTimeout(toastTimersRef.current[toastId]);
        delete toastTimersRef.current[toastId];
        setToasts((cur2) => cur2.filter((item) => item.id !== toastId));
      },
    }]);
  };

  const pushUndoToast = (message, onCommit, onUndo) => {
    const toastId = `${Date.now()}-${Math.random()}`;
    toastTimersRef.current[toastId] = setTimeout(() => {
      delete toastTimersRef.current[toastId];
      setToasts((cur) => cur.filter((item) => item.id !== toastId));
      onCommit();
    }, 7000);
    setToasts((cur) => [...cur, {
      id: toastId, message, type: 'undo',
      undo: () => {
        clearTimeout(toastTimersRef.current[toastId]);
        delete toastTimersRef.current[toastId];
        setToasts((cur2) => cur2.filter((item) => item.id !== toastId));
        onUndo();
      },
    }]);
  };

  const printQRCode = async (relay) => {
    const canvas = document.createElement('canvas');
    await QRCode.toCanvas(canvas, qrUrl(relay), { width: 400, margin: 2, color: { dark: '#000000', light: '#ffffff' } });
    const link = document.createElement('a');
    link.download = `QR-${relay.num}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  const handleLogin = async (event) => {
    event.preventDefault();
    if (loginLoading) return;
    setLoginLoading(true);
    setLoginError('');
    try {
    if (loginStation.startsWith('mexanik:')) {
      const mexId = loginStation.slice('mexanik:'.length);
      let mech = null; let txkToken = null;
      try {
        const res = await mexanikLogin(mexId, loginUsername.trim(), loginPassword);
        if (res?.error === 'LOCKED') { setLoginError(t('txk.err.LOCKED')); return; }
        if (res?.token) { mech = res; txkToken = res.token; }
      } catch {
        // TXK migratsiyasi hali qo'llanmagan bo'lsa — eski usul
        const { data, error } = await supabase.rpc('verify_mexanik_login', { p_id: mexId, p_username: loginUsername.trim(), p_password: loginPassword });
        if (!error) mech = data?.[0] || null;
      }
      if (!mech) { setLoginError(t('login.error')); return; }
      const authObj = { id: mech.id, name: mech.name, isMexanik: true, txkToken };
      setAuth(authObj);
      try { localStorage.setItem('rc_auth', JSON.stringify(authObj)); } catch {}
      setViewMexanik(mech.id); setLoginError(''); setLoginPassword(''); setLoginUsername('');
      return;
    }
    if (loginStation === 'observer') {
      const res = await observerLogin(loginUsername.trim(), loginPassword);
      if (res?.error === 'LOCKED') { setLoginError(t('txk.err.LOCKED')); return; }
      if (!res?.token) { setLoginError(t('login.error')); return; }
      const authObj = { id: `observer:${res.id}`, name: res.name, isObserver: true, txkToken: res.token };
      setAuth(authObj);
      try { localStorage.setItem('rc_auth', JSON.stringify(authObj)); } catch {}
      setLoginError(''); setLoginPassword(''); setLoginUsername('');
      return;
    }
    if (loginStation === 'admin') {
      const { data, error } = await supabase.auth.signInWithPassword({ email: ADMIN_AUTH_EMAIL, password: loginPassword });
      if (error || !data?.user) { setLoginError(t('login.error')); return; }
      const authObj = { id: 'admin', name: 'ADMIN (Barcha stansiyalar)' };
      setAuth(authObj);
      try { localStorage.setItem('rc_auth', JSON.stringify(authObj)); } catch {}
      setLoginError(''); setSearchQuery(''); setFilterStatus('all'); setSelectedRelay(null); setActiveNav('dashboard'); setLoginPassword(''); setLoginUsername('');
      return;
    }
    const { data, error } = await supabase.rpc('verify_station_login', { p_id: loginStation, p_username: loginUsername, p_password: loginPassword });
    const station = data?.[0];
    if (error || !station) { setLoginError(t('login.error')); return; }
    setAuth(station);
    try { localStorage.setItem('rc_auth', JSON.stringify({ id: station.id, name: station.name })); } catch {}
    setLoginError(''); setSearchQuery(''); setFilterStatus('all'); setSelectedRelay(null); setActiveNav('dashboard');
    } catch {
      setLoginError(t('login.error'));
    } finally {
      setLoginLoading(false);
    }
  };

  const handleLogout = () => {
    txkLogout(auth?.txkToken);
    supabase.auth.signOut();
    setAuth(null); setActiveNav('dashboard');
    try { localStorage.removeItem('rc_auth'); localStorage.removeItem('rc_active_nav'); } catch {}
    setSelectedRelay(null); setViewStation(null); setViewMexanik(null); setViewMexanikMonth(null);
    setIsDirty(false); setLoginPassword(''); setLoginUsername(''); setLoginError('');
  };

  const handleSaveEdit = async () => {
    const beforeName = relays.find((r) => r.id === selectedRelay.id)?.name;
    if (selectedRelay.name !== beforeName) {
      const fixedName = await confirmRelayName(selectedRelay.name);
      if (fixedName === null) return;
      selectedRelay.name = fixedName;
    }
    const before = relays.find((r) => r.id === selectedRelay.id);
    // Darhol local state'ni yangilash
    applyLocalUpdate(setRelays, selectedRelay.id, selectedRelay);
    setRelays((cur) => { persistRelays(cur); return cur; });
    const diff = buildRelayDiff(before, selectedRelay, getStationName);

    if (!isOnline() || isTempId(selectedRelay.id)) {
      // Offline — navbatga qo'shamiz
      addToPendingQueue({
        id: createTempId(),
        table: 'relays',
        op: 'update',
        data: { ...selectedRelay },
      });
      pushToast(`${t('toast.saved')} (offline)`, 'success');
      setIsDirty(false); setSelectedRelay(null);
      return;
    }

    try {
      const relay = fromRelay(selectedRelay);
      const { error } = await supabase.rpc('update_relay_anon', {
        p_id: selectedRelay.id,
        p_station_id: relay.station_id,
        p_name: relay.name,
        p_num: relay.num,
        p_stativ: relay.stativ || null,
        p_last_check: relay.last_check || null,
        p_next_check: relay.next_check || null,
        p_note: relay.note || null,
        p_object: relay.object || null,
        p_manzil: relay.manzil || null,
        p_joylashuv: selectedRelay.joylashuv || '',
      });
      if (error) throw error;
      logActivity('update', 'relay', `${selectedRelay.name} (${selectedRelay.num})`, diff.length ? JSON.stringify(diff) : null);
      pushToast(t('toast.saved'), 'success');
    } catch {
      // Tarmoq xatosi — offline navbatga qo'shamiz (ma'lumot yo'qolmaydi)
      addToPendingQueue({
        id: createTempId(),
        table: 'relays',
        op: 'update',
        data: { ...selectedRelay },
      });
      pushToast(`${t('toast.saved')} (offline — keyinroq sinkronlanadi)`, 'success');
    }
    setIsDirty(false); setSelectedRelay(null);
  };

  const handleSaveBulkEdit = async () => {
    const dbUpdates = {}; const localUpdates = {};
    if (bulkEdit.applyStation && bulkEdit.stationId) { dbUpdates.station_id = bulkEdit.stationId; localUpdates.stationId = bulkEdit.stationId; }
    if (bulkEdit.applyNextCheck && bulkEdit.nextCheck) { dbUpdates.next_check = bulkEdit.nextCheck; localUpdates.nextCheck = bulkEdit.nextCheck; }
    if (bulkEdit.applyLastCheck && bulkEdit.lastCheck) { dbUpdates.last_check = bulkEdit.lastCheck; localUpdates.lastCheck = bulkEdit.lastCheck; }
    if (bulkEdit.applyStativ && bulkEdit.stativ.trim()) { dbUpdates.stativ = bulkEdit.stativ.trim(); localUpdates.stativ = bulkEdit.stativ.trim(); }
    if (bulkEdit.applyNote) { dbUpdates.note = bulkEdit.note || null; localUpdates.note = bulkEdit.note; }
    if (Object.keys(dbUpdates).length === 0) return;
    const ids = selectedRelayIds;

    // Darhol local state yangilaymiz (optimistic update)
    setRelays((cur) => cur.map((r) => ids.includes(r.id) ? { ...r, ...localUpdates } : r));
    setRelays((cur) => { persistRelays(cur); return cur; });

    if (!isOnline()) {
      // Offline — har bir relay uchun navbatga qo'shamiz
      ids.forEach((relayId) => {
        addToPendingQueue({ id: createTempId(), table: 'relays', op: 'bulk-update', data: { id: relayId, updates: dbUpdates, localUpdates } });
      });
      pushToast(`${t('toast.saved')} (offline)`, 'success');
    } else {
      try {
        const { error } = await supabase.from('relays').update(dbUpdates).in('id', ids);
        if (error) throw error;
        pushToast(t('toast.saved'), 'success');
      } catch (err) {
        // Server xatosi — offline navbatga qo'shamiz
        ids.forEach((relayId) => {
          addToPendingQueue({ id: createTempId(), table: 'relays', op: 'bulk-update', data: { id: relayId, updates: dbUpdates, localUpdates } });
        });
        pushToast(`${t('toast.saved')} (offline — keyinroq sinkronlanadi)`, 'success');
      }
    }

    const bulkChanges = RELAY_DIFF_FIELDS.filter((f) => f.key in localUpdates)
      .map((f) => ({ field: f.key, after: f.key === 'stationId' ? getStationName(localUpdates[f.key]) : localUpdates[f.key] }));
    logActivity('update', 'relay', t('bulkEdit.logLabel', ids.length), bulkChanges.length ? JSON.stringify(bulkChanges) : null);
    setBulkEditOpen(false); setSelectedRelayIds([]);
    setBulkEdit({ applyStation: false, stationId: '', applyNextCheck: false, nextCheck: '', applyLastCheck: false, lastCheck: '', applyStativ: false, stativ: '', applyNote: false, note: '' });
  };

  const handleAddRelay = async () => {
    if (addingRelay) return; // javob kelguncha qayta bosish ishlamaydi
    setAddingRelay(true);
    try { await doAddRelay(); } finally { setAddingRelay(false); }
  };

  const doAddRelay = async () => {
    const fixedName = await confirmRelayName(newRelay.name);
    if (fixedName === null) return;
    if (fixedName !== newRelay.name) { newRelay.name = fixedName; setNewRelay((r) => ({ ...r, name: fixedName })); }
    // Bazada shu stansiyada shu tur + raqam + stativ bormi?
    const stk = (v) => String(v || '').toLowerCase().replace(/[^0-9a-zа-яё/]/gi, '');
    const num = String(newRelay.num || '').trim();
    if (num && !addClientIdRef.current) {
      const same = relays.find((r) => r.stationId === newRelay.stationId && r.name === fixedName
        && String(r.num || '').trim() === num && stk(r.stativ) === stk(newRelay.stativ));
      if (same && !window.confirm(t('addRelay.dupConfirm', fixedName, num, same.id))) return;
    }
    // Shu forma uchun noyob belgi — qayta yuborilsa ham server ikkinchi marta yozmaydi
    if (!addClientIdRef.current) addClientIdRef.current = newClientId();
    const clientId = addClientIdRef.current;
    const resetForm = () => {
      addClientIdRef.current = null;
      setIsDirty(false);
      setNewRelay({ stationId: newRelay.stationId, name: '', num: '', stativ: '', lastCheck: '', nextCheck: '', note: '' });
    };
    if (!isOnline()) {
      // Offline — temp ID bilan local'ga saqlaymiz
      const tempId = createTempId();
      const tempRelay = { ...newRelay, id: tempId, clientId };
      applyLocalInsert(setRelays, tempRelay);
      setRelays((cur) => { persistRelays(cur); return cur; });
      addToPendingQueue({ id: createTempId(), table: 'relays', op: 'insert', data: tempRelay });
      setQrPreviewRelay(tempRelay);
      resetForm();
      pushToast(`Rele qo'shildi (offline — sinkronlanadi)`, 'success');
      return;
    }
    let data = null;
    try {
      data = await insertRelayOnce({ ...fromRelay(newRelay), client_id: clientId });
    } catch {
      data = null;
    }
    if (!data) {
      // Javob kelmadi: forma saqlanadi, qayta bosish xavfsiz (bir xil belgi — ikki marta yozilmaydi)
      pushToast(t('addRelay.netError'), 'error');
      return;
    }
    const added = toRelay(data);
    if (!relays.some((r) => r.id === added.id)) logActivity('create', 'relay', `${added.name} (${added.num})`);
    setRelays((cur) => { const next = cur.some((r) => r.id === added.id) ? cur : [...cur, added]; persistRelays(next); return next; });
    setQrPreviewRelay(added);
    resetForm();
  };

  const handleAddStation = async () => {
    setStationFormError('');
    if (!newStation.name.trim() || !newStation.username.trim() || !newStation.password.trim()) return;
    const newId = newStation.username.trim().toLowerCase().replace(/\s+/g, '-');
    if (stations.some((s) => s.id === newId)) { setStationFormError(t('errors.usernameTaken', newStation.username)); return; }
    const row = { id: newId, name: newStation.name, username: newStation.username, uchastka_id: newStation.uchastkaId || null };
    applyLocalInsert(setStations, row);
    setStations((cur) => { persistStations(cur); return cur; });
    if (!isOnline()) {
      addToPendingQueue({ id: createTempId(), table: 'stations', op: 'insert', data: { ...row, _password: encodePassword(newStation.password) } });
      logActivity('create', 'station', row.name);
      setIsDirty(false); setNewStation({ name: '', username: '', password: '', uchastkaId: '' });
      return;
    }
    const { error } = await supabase.from('stations').insert(row);
    if (error) { setStationFormError(error.message); applyLocalDelete(setStations, newId); return; }
    const { error: pwError } = await supabase.rpc('set_station_password', { p_id: newId, p_password: newStation.password });
    if (pwError) { setStationFormError(pwError.message); return; }
    logActivity('create', 'station', row.name);
    setIsDirty(false); setNewStation({ name: '', username: '', password: '', uchastkaId: '' });
  };

  const handleUpdateStation = async () => {
    if (!editingStation) return;
    setStationFormError('');
    const oldId = editingStation._originalId;
    const newId = editingStation.username.trim().toLowerCase().replace(/\s+/g, '-');
    if (newId !== oldId && stations.some((s) => s.id === newId)) { setStationFormError(t('errors.usernameTaken', editingStation.username)); return; }
    const row = { id: newId, name: editingStation.name, username: editingStation.username, uchastka_id: editingStation.uchastka_id || null };
    if (oldId !== newId) {
      const { error: renameError } = await supabase.rpc('rename_station', { p_old_id: oldId, p_new_id: newId, p_name: row.name, p_username: row.username, p_uchastka_id: row.uchastka_id });
      if (renameError) { setStationFormError(renameError.message); return; }
      setRelays((cur) => cur.map((r) => r.stationId === oldId ? { ...r, stationId: newId } : r));
    } else {
      const { error } = await supabase.from('stations').update({ name: row.name, username: row.username, uchastka_id: row.uchastka_id }).eq('id', oldId);
      if (error) { setStationFormError(error.message); return; }
    }
    if (editingStation.password.trim()) {
      const { error: pwError } = await supabase.rpc('set_station_password', { p_id: newId, p_password: editingStation.password.trim() });
      if (pwError) { setStationFormError(pwError.message); return; }
    }
    setStations((cur) => cur.map((s) => s.id === oldId ? row : s));
    logActivity('update', 'station', row.name);
    setIsDirty(false); setEditingStation(null);
  };

  const handleDeleteRelay = (id) => {
    const relay = relays.find((r) => r.id === id);
    if (!relay) return;
    applyLocalDelete(setRelays, id);
    setRelays((cur) => { persistRelays(cur); return cur; });
    pushUndoToast(
      t('toast.deleted', `${relay.name} (${relay.num})`),
      async () => {
        if (isTempId(id)) {
          // Hech qachon Supabase'ga kiritilmagan — navbatdan olib tashlash kifoya
          return;
        }
        if (!isOnline()) {
          addToPendingQueue({ id: createTempId(), table: 'relays', op: 'delete', data: { id } });
          return;
        }
        await supabase.from('relays').delete().eq('id', id);
        logActivity('delete', 'relay', `${relay.name} (${relay.num})`);
      },
      () => {
        applyLocalInsert(setRelays, relay);
        setRelays((cur) => { persistRelays(cur); return cur; });
      },
    );
  };

  const handleDeleteStation = () => {
    if (!deleteStationId) return;
    const stationId = deleteStationId;
    const station = stations.find((s) => s.id === stationId);
    const stationRelaysSnapshot = relays.filter((r) => r.stationId === stationId);
    setStations((cur) => cur.filter((s) => s.id !== stationId));
    setRelays((cur) => cur.filter((r) => r.stationId !== stationId));
    setDeleteStationId(null);
    if (!station) return;
    pushUndoToast(
      t('toast.deleted', station.name),
      async () => { await supabase.from('relays').delete().eq('station_id', stationId); await supabase.from('stations').delete().eq('id', stationId); logActivity('delete', 'station', station.name); },
      () => { setStations((cur) => [...cur, station]); setRelays((cur) => [...cur, ...stationRelaysSnapshot]); },
    );
  };

  const handleAddUchastka = async () => {
    setUchastkaFormError('');
    if (!newUchastka.name.trim()) return;
    const newId = newUchastka.name.trim().toLowerCase().replace(/\s+/g, '-');
    if (uchastkalar.some((u) => u.id === newId)) { setUchastkaFormError(t('errors.uchastkaExists', newUchastka.name)); return; }
    const row = { id: newId, name: newUchastka.name };
    applyLocalInsert(setUchastkalar, row);
    setUchastkalar((cur) => { persistUchastkalar(cur); return cur; });
    if (!isOnline()) {
      addToPendingQueue({ id: createTempId(), table: 'uchastkalar', op: 'insert', data: row });
      logActivity('create', 'uchastka', row.name);
      setIsDirty(false); setNewUchastka({ name: '' });
      return;
    }
    const { error } = await supabase.from('uchastkalar').insert(row);
    if (error) { setUchastkaFormError(error.message); applyLocalDelete(setUchastkalar, newId); return; }
    logActivity('create', 'uchastka', row.name);
    setIsDirty(false); setNewUchastka({ name: '' });
  };

  const handleUpdateUchastka = async () => {
    if (!editingUchastka) return;
    const row = { id: editingUchastka.id, name: editingUchastka.name };
    applyLocalUpdate(setUchastkalar, row.id, row);
    setUchastkalar((cur) => { persistUchastkalar(cur); return cur; });
    if (!isOnline()) {
      addToPendingQueue({ id: createTempId(), table: 'uchastkalar', op: 'update', data: row });
      logActivity('update', 'uchastka', row.name);
      setIsDirty(false); setEditingUchastka(null);
      return;
    }
    const { error } = await supabase.from('uchastkalar').update(row).eq('id', row.id);
    if (error) return;
    logActivity('update', 'uchastka', row.name);
    setIsDirty(false); setEditingUchastka(null);
  };

  const handleDeleteUchastka = () => {
    if (!deleteUchastkaId) return;
    const uchastkaId = deleteUchastkaId;
    const uchastka = uchastkalar.find((u) => u.id === uchastkaId);
    const affectedStationIds = stations.filter((s) => s.uchastka_id === uchastkaId).map((s) => s.id);
    setStations((cur) => cur.map((s) => s.uchastka_id === uchastkaId ? { ...s, uchastka_id: null } : s));
    setUchastkalar((cur) => cur.filter((u) => u.id !== uchastkaId));
    setDeleteUchastkaId(null);
    if (!uchastka) return;
    pushUndoToast(
      t('toast.deleted', uchastka.name),
      async () => { await supabase.from('stations').update({ uchastka_id: null }).eq('uchastka_id', uchastkaId); await supabase.from('uchastkalar').delete().eq('id', uchastkaId); logActivity('delete', 'uchastka', uchastka.name); },
      () => { setUchastkalar((cur) => [...cur, uchastka]); setStations((cur) => cur.map((s) => affectedStationIds.includes(s.id) ? { ...s, uchastka_id: uchastkaId } : s)); },
    );
  };

  const handleAddMexanik = async () => {
    setMexanikFormError('');
    if (!newMexanik.name.trim()) return;
    const newId = newMexanik.name.trim().toLowerCase().replace(/\s+/g, '-');
    if (mexaniklar.some((m) => m.id === newId)) { setMexanikFormError(t('errors.mexanikExists', newMexanik.name)); return; }
    const row = { id: newId, name: newMexanik.name, username: newMexanik.username.trim() || null, lavozim: newMexanik.lavozim || null, on_leave: !!newMexanik.on_leave, sex: newMexanik.sex || null };
    applyLocalInsert(setMexaniklar, row);
    setMexaniklar((cur) => { persistMexaniklar(cur); return cur; });
    if (!isOnline()) {
      addToPendingQueue({ id: createTempId(), table: 'mexaniklar', op: 'insert', data: { ...row, _password: encodePassword(newMexanik.password.trim()) } });
      logActivity('create', 'mexanik', row.name);
      setIsDirty(false); setNewMexanik({ name: '', username: '', password: '', lavozim: '', on_leave: false, sex: newMexanik.sex || 'kip-smb' });
      return;
    }
    const { error } = await supabase.from('mexaniklar').insert(row);
    if (error) { setMexanikFormError(error.message); applyLocalDelete(setMexaniklar, newId); return; }
    if (newMexanik.username.trim() && newMexanik.password.trim()) {
      const { error: pwError } = await supabase.rpc('set_mexanik_password', { p_id: newId, p_password: newMexanik.password.trim() });
      if (pwError) { setMexanikFormError(pwError.message); return; }
    }
    logActivity('create', 'mexanik', row.name);
    setIsDirty(false); setNewMexanik({ name: '', username: '', password: '', lavozim: '', on_leave: false, sex: newMexanik.sex || 'kip-smb' });
  };

  const handleUpdateMexanik = async () => {
    if (!editingMexanik) return;
    const row = { id: editingMexanik.id, name: editingMexanik.name, username: editingMexanik.username.trim() || null, lavozim: editingMexanik.lavozim || null, on_leave: !!editingMexanik.on_leave, sex: editingMexanik.sex || null };
    applyLocalUpdate(setMexaniklar, row.id, row);
    setMexaniklar((cur) => { persistMexaniklar(cur); return cur; });
    if (!isOnline()) {
      addToPendingQueue({ id: createTempId(), table: 'mexaniklar', op: 'update', data: { ...row, _password: encodePassword(editingMexanik.password.trim()) } });
      logActivity('update', 'mexanik', row.name);
      setIsDirty(false); setEditingMexanik(null);
      return;
    }
    const { error } = await supabase.from('mexaniklar').update(row).eq('id', row.id);
    if (error) return;
    if (editingMexanik.password.trim()) {
      const { error: pwError } = await supabase.rpc('set_mexanik_password', { p_id: row.id, p_password: editingMexanik.password.trim() });
      if (pwError) return;
    }
    logActivity('update', 'mexanik', row.name);
    // Ta'tilga chiqdi — bajarilmagan qoldig'i shu sex va lavozimdagilarga o'tadi
    const wasOnLeave = !!mexaniklar.find((m) => m.id === row.id)?.on_leave;
    if (row.on_leave && !wasOnLeave && auth?.id === 'admin') {
      try { const r = await transferLeave(row.id); if (r?.moved) pushToast(t('txk.leaveMoved', r.moved), 'success'); } catch {}
    }
    setIsDirty(false); setEditingMexanik(null);
  };

  const handleDeleteMexanik = () => {
    if (!deleteMexanikId) return;
    const mexanikId = deleteMexanikId;
    const mexanik = mexaniklar.find((m) => m.id === mexanikId);
    setMexaniklar((cur) => cur.filter((m) => m.id !== mexanikId));
    setDeleteMexanikId(null);
    if (!mexanik) return;
    pushUndoToast(
      t('toast.deleted', mexanik.name),
      async () => { await supabase.from('mexaniklar').delete().eq('id', mexanikId); logActivity('delete', 'mexanik', mexanik.name); },
      () => setMexaniklar((cur) => [...cur, mexanik]),
    );
  };

  const exportToPDF = async () => {
    const doc = new jsPDF();
    await registerPdfFont(doc);
    doc.setFontSize(16);
    doc.text(`Rele-Control — ${auth?.id === 'admin' ? 'ADMIN hisobot' : auth?.name || 'Hisobot'}`, 14, 16);
    doc.setFontSize(10);
    let y = 30;
    stationRelays.forEach((r, i) => {
      if (y > 280) { doc.addPage(); y = 20; }
      doc.text(`${i + 1}. ${r.name} (${r.num}) | ${r.nextCheck || '—'} [${r.status.toUpperCase()}]`, 14, y);
      y += 8;
    });
    doc.save('rele-hisobot.pdf');
  };

  const csvHeaders = [t('field.name'), t('field.factoryNum'), t('common.station'), t('field.stativNum'), t('field.lastCheck'), t('field.nextCheck'), t('field.checkedBy')];

  const exportRelaysToCSV = () => {
    const rows = visibleRelays.map((r) => [r.name, r.num, getStationName(r.stationId), r.stativ, r.lastCheck, r.nextCheck, r.note]);
    const csv = [csvHeaders, ...rows].map((row) => row.map(csvEscape).join(',')).join('\r\n');
    downloadTextFile('relelar.csv', csv);
  };

  const exportRelaysToExcel = () => {
    const workbook = XLSX.utils.book_new();

    // 1-sheet: barcha relelar
    const allRows = relays.map((r) => [r.name, r.num, getStationName(r.stationId), r.stativ || '', r.lastCheck || '', r.nextCheck || '', r.note || '']);
    const allSheet = XLSX.utils.aoa_to_sheet([csvHeaders, ...allRows]);
    XLSX.utils.book_append_sheet(workbook, allSheet, 'Barcha relelar');

    // Har bir stansiya uchun alohida sheet
    const activeStations = stations.filter((s) => s.id !== 'admin');
    activeStations.forEach((station) => {
      const stationRelays = relays.filter((r) => r.stationId === station.id);
      if (stationRelays.length === 0) return;
      const rows = stationRelays.map((r) => [r.name, r.num, getStationName(r.stationId), r.stativ || '', r.lastCheck || '', r.nextCheck || '', r.note || '']);
      const sheet = XLSX.utils.aoa_to_sheet([csvHeaders, ...rows]);
      // Sheet nomi max 31 ta belgidan oshmasligi kerak (Excel cheklovi)
      const sheetName = station.name.slice(0, 31);
      XLSX.utils.book_append_sheet(workbook, sheet, sheetName);
    });

    XLSX.writeFile(workbook, 'barcha-relelar.xlsx');
  };

  const downloadRelayImportTemplate = () => {
    const example = ['RPU-3', '12345', stations.find((s) => s.id !== 'admin')?.name || '', '1-2', '2026-01-15', '2026-07-15', ''];
    const csv = [csvHeaders, example].map((row) => row.map(csvEscape).join(',')).join('\r\n');
    downloadTextFile('rele-shablon.csv', csv);
  };

  const downloadRelayImportTemplateXLSX = () => {
    const example = ['RPU-3', '12345', stations.find((s) => s.id !== 'admin')?.name || '', '1-2', '2026-01-15', '2026-07-15', ''];
    const worksheet = XLSX.utils.aoa_to_sheet([csvHeaders, example]);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Shablon');
    XLSX.writeFile(workbook, 'rele-shablon.xlsx');
  };

  const handleRelayImportFile = async (file) => {
    const ext = file.name.split('.').pop().toLowerCase();
    let rows;
    if (ext === 'xlsx' || ext === 'xls') {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const sheetName = workbook.SheetNames[0];
      const sheet = workbook.Sheets[sheetName];
      rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' }).map(
        (row) => row.map((cell) => String(cell ?? ''))
      ).filter((r) => r.some((c) => c.trim() !== ''));
    } else {
      const text = await file.text();
      rows = parseCSV(text);
    }
    if (rows.length < 2) { setImportPreview({ error: t('bulkImport.emptyFile'), rows: [] }); setImportModalOpen(true); return; }
    const headerRow = rows[0].map((h) => h.trim().toLowerCase());
    const fieldIndexes = {};
    headerRow.forEach((h, idx) => { const fieldKey = CSV_HEADER_TO_FIELD[h]; if (fieldKey) fieldIndexes[fieldKey] = idx; });
    if (fieldIndexes.name === undefined || fieldIndexes.num === undefined || fieldIndexes.station === undefined) {
      setImportPreview({ error: t('bulkImport.missingColumns'), rows: [] }); setImportModalOpen(true); return;
    }
    const fileKey = stableClientId(JSON.stringify(rows)); // bir xil fayl → bir xil belgilar
    const stk = (v) => String(v || '').toLowerCase().replace(/[^0-9a-zа-яё/]/gi, '');
    const dbKey = new Map();
    relays.forEach((r) => { if (String(r.num || '').trim()) dbKey.set(`${r.stationId}|${r.name}|${String(r.num).trim()}|${stk(r.stativ)}`, r.id); });
    const seen = new Set();
    const parsed = rows.slice(1).map((cols, rowIdx) => {
      const stationName = (cols[fieldIndexes.station] || '').trim();
      const station = stations.find((s) => s.id !== 'admin' && s.name.trim().toLowerCase() === stationName.toLowerCase());
      return {
        name: resolveType((cols[fieldIndexes.name] || '').trim(), relayTypeIndex).type, num: (cols[fieldIndexes.num] || '').trim(),
        stationName, stationId: station?.id || null,
        stativ: fieldIndexes.stativ !== undefined ? (cols[fieldIndexes.stativ] || '').trim() : '',
        lastCheck: fieldIndexes.lastCheck !== undefined ? (cols[fieldIndexes.lastCheck] || '').trim() : '',
        nextCheck: fieldIndexes.nextCheck !== undefined ? (cols[fieldIndexes.nextCheck] || '').trim() : '',
        note: fieldIndexes.note !== undefined ? (cols[fieldIndexes.note] || '').trim() : '',
        clientId: stableClientId(`${fileKey}:${rowIdx}`),
      };
    }).map((r) => {
      if (!(r.name && r.num && r.stationId)) return r;
      const k = `${r.stationId}|${r.name}|${r.num}|${stk(r.stativ)}`;
      if (dbKey.has(k)) return { ...r, dupDb: dbKey.get(k) };
      if (seen.has(k)) return { ...r, dupFile: true };
      seen.add(k); return r;
    });
    setImportPreview({ rows: parsed }); setImportModalOpen(true);
  };

  const handleConfirmImport = async () => {
    if (!importPreview || importing) return;
    const validRows = importPreview.rows.filter((r) => r.name && r.num && r.stationId && !r.dupDb && !r.dupFile);
    if (validRows.length === 0) return;
    setImporting(true);
    try {
      const toInsert = validRows.map((r) => ({
        station_id: r.stationId, name: r.name, num: r.num,
        stativ: r.stativ || null, last_check: r.lastCheck || null,
        next_check: r.nextCheck || null, note: r.note || null, client_id: r.clientId,
      }));
      const { rows: saved, missing } = await insertRelaysOnce(toInsert);
      let added = 0;
      setRelays((cur) => {
        const have = new Set(cur.map((r) => r.id));
        const fresh = saved.filter((r) => !have.has(r.id)).map(toRelay);
        added = fresh.length;
        const next = fresh.length ? [...cur, ...fresh] : cur;
        if (fresh.length) persistRelays(next);
        return next;
      });
      if (added) logActivity('create', 'relay', t('bulkImport.logLabel', added));
      if (missing > 0) {
        pushToast(t('bulkImport.partial', saved.length, missing), 'error');
        return; // oyna ochiq qoladi — qayta bosish xavfsiz
      }
      pushToast(t('bulkImport.done', saved.length), 'success');
      setImportModalOpen(false); setImportPreview(null);
    } finally { setImporting(false); }
  };

  const exportMonthlyPlanPDF = async () => {
    const doc = new jsPDF();
    await registerPdfFont(doc);
    doc.setFontSize(16); doc.text("Oylik tekshiruv rejasi (muddati yaqin relelar)", 14, 16);
    doc.setFontSize(10); let y = 30;
    monthlyPlanByStation.forEach((group) => {
      if (y > 270) { doc.addPage(); y = 20; }
      doc.setFont('Roboto', 'bold'); doc.text(`${group.station.name} (${group.relays.length} ta)`, 14, y); y += 7;
      doc.setFont('Roboto', 'normal');
      group.relays.forEach((r, i) => { if (y > 280) { doc.addPage(); y = 20; } doc.text(`  ${i + 1}. ${r.name} (${r.num}) — ${r.nextCheck}`, 14, y); y += 7; });
      y += 4;
    });
    doc.save('oylik-reja.pdf');
  };

  const exportMexanikMonthPDF = async () => {
    if (!viewMexanikData) return;
    const monthLabel = formatMonth(thisMonthKey, 'uz');
    const doc = new jsPDF();
    await registerPdfFont(doc);
    let y = 16;
    doc.setFontSize(16); doc.text(viewMexanikData.name, 14, y); y += 10;
    doc.setFontSize(10); doc.text(`Jami tekshirilgan relelar: ${viewMexanikRelays.length} ta`, 14, y); y += 10;
    doc.setFont('Roboto', 'bold'); doc.text(`${monthLabel} oyida tekshirilgan: ${viewMexanikThisMonthRelays.length} ta`, 14, y); y += 8;
    doc.setFont('Roboto', 'normal');
    if (viewMexanikThisMonthRelays.length === 0) { doc.text("Bu oyda tekshirilgan rele yo'q", 14, y); y += 8; }
    else { viewMexanikThisMonthRelays.forEach((r, i) => { if (y > 280) { doc.addPage(); y = 20; } doc.text(`  ${i + 1}. ${r.name} (${r.num}) — ${getStationName(r.stationId)} — ${r.lastCheck}`, 14, y); y += 8; }); }
    y += 4;
    if (y > 260) { doc.addPage(); y = 20; }
    doc.setFont('Roboto', 'bold'); doc.text("Oylar bo'yicha statistika", 14, y); y += 8;
    doc.setFont('Roboto', 'normal');
    viewMexanikMonthCounts.forEach((item) => { if (y > 280) { doc.addPage(); y = 20; } const label = item.month ? formatMonth(item.month, 'uz') : 'Sana kiritilmagan'; doc.text(`  ${label} — ${item.count} ta`, 14, y); y += 7; });
    doc.save(`mexanik-${viewMexanikData.id}-${thisMonthKey}.pdf`);
  };

  const openGlobalSearchRelay = (relay) => { setGlobalSearchOpen(false); setGlobalSearchQuery(''); setActiveNav('relays'); setIsDirty(false); setSelectedRelay({ ...relay }); };
  const openGlobalSearchStation = (station) => { setGlobalSearchOpen(false); setGlobalSearchQuery(''); setActiveNav('stations'); setViewStation(station.id); };
  const openGlobalSearchUchastka = (uchastka) => { setGlobalSearchOpen(false); setGlobalSearchQuery(''); setActiveNav('uchastkalar'); setIsDirty(false); setEditingUchastka({ id: uchastka.id, name: uchastka.name }); };
  const openGlobalSearchMexanik = (mexanik) => { setGlobalSearchOpen(false); setGlobalSearchQuery(''); setActiveNav('mexaniklar'); setViewMexanik(mexanik.id); setViewMexanikMonth(null); };

  // ── Early returns ─────────────────────────────────────────────────────────
  if (loading && !/^\/relay\/\d+$/.test(window.location.pathname)) {
    return <LoadingScreen t={t} />;
  }

  if (publicRelayLoading) {
    return <LoadingScreen t={t} />;
  }

  if (publicRelayNotFound) {
    return (
      <div className="bg-slate-950 text-slate-100 min-h-screen font-sans flex items-center justify-center p-4">
        <div className="text-center">
          <div className="text-6xl mb-4">⚠️</div>
          <h2 className="text-2xl font-bold text-white mb-2">Rele topilmadi</h2>
          <p className="text-white/50">Bu QR kod eskirgan yoki rele o'chirilgan bo'lishi mumkin.</p>
        </div>
      </div>
    );
  }

  if (publicRelay) {
    return <PublicRelayPage relay={publicRelay} lang={lang} cycleLang={cycleLang} t={t} getStationName={getStationName} />;
  }

  if (!auth) {
    return (
      <LoginPage
        lang={lang} cycleLang={cycleLang} theme={theme} toggleTheme={toggleTheme} t={t}
        relays={relays} stations={stations} mexaniklar={mexaniklar}
        loginStation={loginStation} setLoginStation={setLoginStation}
        loginUsername={loginUsername} setLoginUsername={setLoginUsername}
        loginPassword={loginPassword} setLoginPassword={setLoginPassword}
        showLoginPassword={showLoginPassword} setShowLoginPassword={setShowLoginPassword}
        loginError={loginError} handleLogin={handleLogin}
        loginLoading={loginLoading}
      />
    );
  }

  if (auth?.isObserver) {
    return (
      <ObserverPage
        lang={lang} cycleLang={cycleLang} theme={theme} toggleTheme={toggleTheme} t={t}
        auth={auth} relays={relays} mexaniklar={mexaniklar} getStationName={getStationName}
        handleLogout={handleLogout} onSessionExpired={handleLogout}
      />
    );
  }

  if (auth?.isMexanik) {
    return (
      <MexanikPage auth={auth} onSessionExpired={handleLogout}
        lang={lang} cycleLang={cycleLang} theme={theme} toggleTheme={toggleTheme} t={t}
        viewMexanikData={viewMexanikData} viewMexanikRelays={viewMexanikRelays}
        viewMexanikThisMonthRelays={viewMexanikThisMonthRelays} thisMonthKey={thisMonthKey}
        viewMexanikMonthCounts={viewMexanikMonthCounts} viewMexanikMonth={viewMexanikMonth} setViewMexanikMonth={setViewMexanikMonth}
        viewMexanikMonthRelays={viewMexanikMonthRelays} getStationName={getStationName}
        exportMexanikMonthPDF={exportMexanikMonthPDF} handleLogout={handleLogout}
      />
    );
  }

  // ── Main layout ───────────────────────────────────────────────────────────
  return (
    <div className="bg-slate-950 text-slate-100 min-h-screen font-sans transition-colors duration-300">
      {/* Offline/Online status banner */}
      <OfflineBanner />

      <div className="fixed inset-0 pointer-events-none overflow-hidden">
        <div className="absolute -top-40 -right-40 h-96 w-96 rounded-full bg-amber-500/10 blur-[120px] animate-float" />
        <div className="absolute -bottom-40 -left-40 h-96 w-96 rounded-full bg-cyan-500/10 blur-[120px] animate-float" style={{ animationDelay: '-3s' }} />
      </div>

      {/* Mobile top bar */}
      <div className="lg:hidden fixed top-0 left-0 right-0 z-30 h-14 flex items-center gap-3 px-4 glass border-b border-white/5">
        <button onClick={() => setSidebarOpen(true)}
          className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/10 text-white/70 transition hover:bg-white/20 hover:text-white">
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>
        <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400 to-orange-500 shadow-lg shadow-amber-500/20">
          <span className="text-sm font-black text-slate-950">R</span>
        </div>
        <span className="text-sm font-bold tracking-widest text-white flex-1">RELE CONTROL</span>
        <LanguageToggle lang={lang} onCycle={cycleLang} />
        <ThemeToggle theme={theme} onToggle={toggleTheme} t={t} />
      </div>

      {/* Mobile sidebar overlay */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 bg-slate-950/50 lg:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      <div className="relative flex min-h-screen">
        <AppSidebar
          t={t} auth={auth} lang={lang} cycleLang={cycleLang} theme={theme} toggleTheme={toggleTheme}
          filteredNav={filteredNav} activeNav={activeNav} setActiveNav={setActiveNav}
          sidebarOpen={sidebarOpen} setSidebarOpen={setSidebarOpen}
          confirmDiscard={confirmDiscard} setIsDirty={setIsDirty}
          setViewStation={setViewStation} setViewMexanik={setViewMexanik} setViewMexanikMonth={setViewMexanikMonth}
          setGlobalSearchOpen={setGlobalSearchOpen} handleLogout={handleLogout}
        />

        <main className="lg:ml-64 flex-1 min-w-0 overflow-x-hidden pt-14 px-4 lg:pt-6 lg:px-6 lg:pb-6 space-y-6 pb-safe-bottom">
          {viewStation ? (
            <StationDetailView
              t={t} auth={auth}
              viewStationData={viewStationData} viewStationStats={viewStationStats}
              viewStationRelays={viewStationRelays} viewStationNameCounts={viewStationNameCounts}
              viewStationNameFilter={viewStationNameFilter} setViewStationNameFilter={setViewStationNameFilter}
              filteredViewStationRelays={filteredViewStationRelays}
              setViewStation={setViewStation} setSelectedRelay={setSelectedRelay} setIsDirty={setIsDirty}
              printQRCode={printQRCode} handleDeleteRelay={handleDeleteRelay}
              setEditingStation={setEditingStation}
            />
          ) : viewMexanik ? (
            <div className="space-y-6 animate-fade-in">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="flex items-center gap-3">
                  <button onClick={() => { setViewMexanik(null); setViewMexanikMonth(null); }}
                    className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-white/10 text-white/70 transition hover:bg-white/20 hover:text-white">
                    <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
                    </svg>
                  </button>
                  <div>
                    <h2 className="text-2xl font-black text-white">{viewMexanikData?.name}</h2>
                    <p className="text-sm text-white/40 mt-1">{t('mexanikView.subtitle')}</p>
                  </div>
                </div>
                {viewMexanikRelays.length > 0 && (
                  <button onClick={exportMexanikMonthPDF}
                    className="rounded-xl bg-red-500/10 border border-red-500/20 px-4 py-2 text-xs font-semibold text-red-400 transition hover:bg-red-500/20">
                    {t('common.pdfExport')}
                  </button>
                )}
              </div>
              <MexanikStatsPanel
                t={t} lang={lang} relays={viewMexanikRelays}
                thisMonthRelays={viewMexanikThisMonthRelays} thisMonthKey={thisMonthKey}
                monthCounts={viewMexanikMonthCounts} selectedMonth={viewMexanikMonth}
                onSelectMonth={setViewMexanikMonth} monthRelays={viewMexanikMonthRelays}
                getStationName={getStationName}
              />
            </div>
          ) : (
            <>
              {activeNav === 'dashboard' && (
                <DashboardPage
                  t={t} stats={stats} stationRelays={stationRelays}
                  visibleStations={visibleStations} globalNameCounts={globalNameCounts}
                  relays={relays} getRelayStatusFromDate={getRelayStatusFromDate}
                  setActiveNav={setActiveNav} setFilterStatus={setFilterStatus}
                  setSearchQuery={setSearchQuery} setViewStation={setViewStation}
                />
              )}
              {activeNav === 'relays' && (
                <RelaysPage
                  t={t} auth={auth} pagedRelays={pagedRelays} visibleRelays={visibleRelays}
                  stations={stations} getStationName={getStationName}
                  searchQuery={searchQuery} setSearchQuery={setSearchQuery}
                  filterStatus={filterStatus} setFilterStatus={setFilterStatus} statusCounts={statusCounts}
                  adminFilterStation={adminFilterStation} setAdminFilterStation={setAdminFilterStation}
                  selectedRelayIds={selectedRelayIds} setSelectedRelayIds={setSelectedRelayIds}
                  setBulkEditOpen={setBulkEditOpen}
                  relayPage={relayPage} setRelayPage={setRelayPage}
                  relayPageCount={relayPageCount} relayPageSize={relayPageSize} setRelayPageSize={setRelayPageSize}
                  importFileInputRef={importFileInputRef} handleRelayImportFile={handleRelayImportFile}
                  exportToPDF={exportToPDF} exportRelaysToCSV={exportRelaysToCSV} exportRelaysToExcel={exportRelaysToExcel}
                  downloadRelayImportTemplate={downloadRelayImportTemplate}
                  downloadRelayImportTemplateXLSX={downloadRelayImportTemplateXLSX}
                  setSelectedRelay={setSelectedRelay} setIsDirty={setIsDirty}
                  printQRCode={printQRCode} handleDeleteRelay={handleDeleteRelay}
                />
              )}
              {activeNav === 'add-relay' && auth?.id === 'admin' && (
                <AddRelayPage
                  relayTypes={relayTypes} relayTypeIndex={relayTypeIndex} relayTypeCounts={relayTypeCounts}
                  t={t} newRelay={newRelay} setNewRelay={setNewRelay}
                  stations={stations} mexaniklar={mexaniklar}
                  handleAddRelay={handleAddRelay} addingRelay={addingRelay} confirmDiscard={confirmDiscard}
                  setIsDirty={setIsDirty} setActiveNav={setActiveNav}
                />
              )}
              {activeNav === 'stations' && auth?.id === 'admin' && (
                <StationsPage
                  t={t} stations={stations} relays={relays}
                  setEditingStation={setEditingStation} setDeleteStationId={setDeleteStationId}
                  setIsDirty={setIsDirty} getUchastkaName={getUchastkaName}
                />
              )}
              {activeNav === 'add-station' && auth?.id === 'admin' && (
                <AddStationPage
                  t={t} newStation={newStation} setNewStation={setNewStation}
                  uchastkalar={uchastkalar} handleAddStation={handleAddStation}
                  stationFormError={stationFormError} confirmDiscard={confirmDiscard}
                  setIsDirty={setIsDirty} setStationFormError={setStationFormError} setActiveNav={setActiveNav}
                />
              )}
              {activeNav === 'monthly-plan' && auth?.id === 'admin' && (
                <MonthlyPlanPage
                  t={t} monthlyPlanByStation={monthlyPlanByStation}
                  visibleMonthlyPlan={visibleMonthlyPlan}
                  monthlyPlanSearch={monthlyPlanSearch} setMonthlyPlanSearch={setMonthlyPlanSearch}
                  exportMonthlyPlanPDF={exportMonthlyPlanPDF}
                />
              )}
              {activeNav === 'relay-types' && auth?.id === 'admin' && (
                <RelayTypesPage t={t} types={relayTypes} reloadTypes={reloadRelayTypes} relays={relays} mexaniklar={mexaniklar} pushToast={pushToast}
                  onTypesMerged={(from, to) => setRelays((cur) => { const next = cur.map((r) => (r.name === from ? { ...r, name: to } : r)); persistRelays(next); return next; })} />
              )}
              {activeNav === 'stats' && auth?.id === 'admin' && (
                <StatsPage t={t} lang={lang} mexaniklar={mexaniklar} onOpenPlan={() => setActiveNav('plan-grafik')} />
              )}
              {activeNav === 'plan-grafik' && auth?.id === 'admin' && (
                <PlanGrafikPage
                  t={t} lang={lang} relays={relays} stations={stations} mexaniklar={mexaniklar} relayTypes={relayTypes}
                  pushToast={pushToast} getStationName={getStationName}
                />
              )}
              {activeNav === 'uchastkalar' && auth?.id === 'admin' && (
                <UchastkalarPage
                  t={t} uchastkalar={uchastkalar} visibleUchastkalar={visibleUchastkalar}
                  uchastkaSearch={uchastkaSearch} setUchastkaSearch={setUchastkaSearch}
                  stations={stations} relays={relays}
                  setEditingUchastka={setEditingUchastka} setDeleteUchastkaId={setDeleteUchastkaId} setIsDirty={setIsDirty}
                />
              )}
              {activeNav === 'add-uchastka' && auth?.id === 'admin' && (
                <AddUchastkaPage
                  t={t} newUchastka={newUchastka} setNewUchastka={setNewUchastka}
                  handleAddUchastka={handleAddUchastka} uchastkaFormError={uchastkaFormError}
                  confirmDiscard={confirmDiscard} setIsDirty={setIsDirty}
                  setUchastkaFormError={setUchastkaFormError} setActiveNav={setActiveNav}
                />
              )}
              {activeNav === 'mexaniklar' && auth?.id === 'admin' && (
                <MexaniklarPage
                  t={t} mexaniklar={mexaniklar} visibleMexaniklar={visibleMexaniklar}
                  mexanikSearch={mexanikSearch} setMexanikSearch={setMexanikSearch}
                  setEditingMexanik={setEditingMexanik} setDeleteMexanikId={setDeleteMexanikId}
                  setViewMexanik={setViewMexanik} setViewMexanikMonth={setViewMexanikMonth} setIsDirty={setIsDirty}
                />
              )}
              {activeNav === 'add-mexanik' && auth?.id === 'admin' && (
                <AddMexanikPage
                  t={t} newMexanik={newMexanik} setNewMexanik={setNewMexanik}
                  handleAddMexanik={handleAddMexanik} mexanikFormError={mexanikFormError}
                  confirmDiscard={confirmDiscard} setIsDirty={setIsDirty}
                  setMexanikFormError={setMexanikFormError} setActiveNav={setActiveNav}
                />
              )}
              {activeNav === 'activity-log' && auth?.id === 'admin' && (
                <ActivityLogPage t={t} lang={lang} activityLog={activityLog} activityLogLoading={activityLogLoading} />
              )}
              {activeNav === 'settings' && auth?.id === 'admin' && (
                <SettingsPage
                  t={t} publicUrl={publicUrl} publicUrlInput={publicUrlInput}
                  setPublicUrlInput={setPublicUrlInput} setPublicUrl={setPublicUrl}
                />
              )}
              {activeNav === 'help' && (
                <HelpPage t={t} auth={auth} />
              )}
            </>
          )}
        </main>
      </div>

      {/* Modals */}
      <EditRelayModal relayTypes={relayTypes} relayTypeIndex={relayTypeIndex} relayTypeCounts={relayTypeCounts}
        t={t} auth={auth} selectedRelay={selectedRelay} setSelectedRelay={setSelectedRelay}
        stations={stations} mexaniklar={mexaniklar}
        handleSaveEdit={handleSaveEdit} confirmDiscard={confirmDiscard} setIsDirty={setIsDirty}
      />
      <BulkEditModal
        t={t} bulkEditOpen={bulkEditOpen} setBulkEditOpen={setBulkEditOpen}
        bulkEdit={bulkEdit} setBulkEdit={setBulkEdit}
        stations={stations} mexaniklar={mexaniklar}
        handleSaveBulkEdit={handleSaveBulkEdit} selectedRelayIds={selectedRelayIds}
      />
      <ImportModal
        t={t} importModalOpen={importModalOpen} setImportModalOpen={setImportModalOpen}
        importPreview={importPreview} setImportPreview={setImportPreview}
        importValidRows={importValidRows} importInvalidCount={importInvalidCount} importSkipCount={importSkipCount} importing={importing}
        handleConfirmImport={handleConfirmImport}
      />
      <EditStationModal
        t={t} editingStation={editingStation} setEditingStation={setEditingStation}
        uchastkalar={uchastkalar} handleUpdateStation={handleUpdateStation}
        stationFormError={stationFormError} setStationFormError={setStationFormError}
        confirmDiscard={confirmDiscard} setIsDirty={setIsDirty}
      />
      <ConfirmModal
        isOpen={!!deleteStationId} title={t('confirmStation.title')}
        message={t('confirmStation.message')}
        onConfirm={handleDeleteStation} onCancel={() => setDeleteStationId(null)} t={t}
      />
      <EditUchastkaModal
        t={t} editingUchastka={editingUchastka} setEditingUchastka={setEditingUchastka}
        handleUpdateUchastka={handleUpdateUchastka} confirmDiscard={confirmDiscard} setIsDirty={setIsDirty}
      />
      <ConfirmModal
        isOpen={!!deleteUchastkaId} title={t('confirmUchastka.title')}
        message={t('confirmUchastka.message')}
        onConfirm={handleDeleteUchastka} onCancel={() => setDeleteUchastkaId(null)} t={t}
      />
      <EditMexanikModal
        t={t} editingMexanik={editingMexanik} setEditingMexanik={setEditingMexanik}
        handleUpdateMexanik={handleUpdateMexanik} confirmDiscard={confirmDiscard} setIsDirty={setIsDirty}
      />
      <ConfirmModal
        isOpen={!!deleteMexanikId} title={t('confirmMexanik.title')}
        message={t('confirmMexanik.message')}
        onConfirm={handleDeleteMexanik} onCancel={() => setDeleteMexanikId(null)} t={t}
      />
      <QrPreviewModal
        t={t} qrPreviewRelay={qrPreviewRelay} setQrPreviewRelay={setQrPreviewRelay}
        printQRCode={printQRCode} getStationName={getStationName}
      />
      <GlobalSearchModal
        t={t} globalSearchOpen={globalSearchOpen} setGlobalSearchOpen={setGlobalSearchOpen}
        globalSearchQuery={globalSearchQuery} setGlobalSearchQuery={setGlobalSearchQuery}
        globalSearchResults={globalSearchResults} globalSearchHasResults={globalSearchHasResults}
        openGlobalSearchRelay={openGlobalSearchRelay} openGlobalSearchStation={openGlobalSearchStation}
        openGlobalSearchUchastka={openGlobalSearchUchastka} openGlobalSearchMexanik={openGlobalSearchMexanik}
        getStationName={getStationName}
      />

      <MobileBottomNav
        t={t} auth={auth} activeNav={activeNav} setActiveNav={setActiveNav}
        setSidebarOpen={setSidebarOpen} confirmDiscard={confirmDiscard}
        setIsDirty={setIsDirty} setViewStation={setViewStation}
        setViewMexanik={setViewMexanik} setViewMexanikMonth={setViewMexanikMonth}
      />

      <ToastContainer t={t} toasts={toasts} />
    </div>
  );
}
