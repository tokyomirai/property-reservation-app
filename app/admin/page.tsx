'use client';

import { useState, useEffect, useRef } from 'react';
import CalendarTab from './CalendarTab';
import KeyBoxTab from './KeyBoxTab';
import ManualTab from './ManualTab';
import OperationHistoryModal from './OperationHistoryModal';
import StickyHScroll from './StickyHScroll';
import { COMPANY_NAME, COMPANY_PHONE, CANCEL_NOTICE_TITLE } from '../../utils/company';
import { cardKindLabel } from '../../utils/businessCard';
import { formatViewingSlash } from '../../utils/viewingWindow';
import { lacksBranchNumber } from '../../utils/address';

interface Property {
  id: string;
  name: string;
  address: string;
  /** 枝番込みの正確な住所。公開側には出さず、内見承認後に仲介会社へ開示する。 */
  fullAddress: string;
  salesStatus: string;
  // 仕入決済前（販売状況から分離した専用フラグ）
  isAcquisitionPending: boolean;
  viewingStatus: string;
  // 内見受付開始日（"YYYY-MM-DD"）。未設定は null。
  viewingStartDate: string | null;
  isPublished: boolean;
  // 売却済み（NULL/空=未売却）。履歴は残したまま一覧除外・非公開・新規予約停止。
  soldAt?: string | null;
  soldBy?: string;
  hasKeyBox: string;
  keyBoxNumber: string;
  unlockCode: string;
  setupLocation: string;
  hasSlippers: string;
  hasSignboard: string;
  notes: string;
  internalMemo: string;
  salesRepEmail: string;
  documentUrl: string;
  youtubeUrl: string;
  panoramaUrl: string;
  lastUpdatedBy: string;
  updatedAt: string;
}

interface Reservation {
  id: string;
  propertyId: string;
  propertyName: string;
  companyName: string;
  agentName: string;
  /** 仲介会社の代表電話番号 */
  phone: string;
  /** 仲介会社ご担当者の携帯番号 */
  mobilePhone: string;
  email: string;
  cardFileName: string;
  cardMimeType: string;
  hasCard: boolean;
  preferredDate: string;
  preferredTime: string;
  startTime: string;
  endTime: string;
  notes: string;
  status: string;
  // 最終処理者（承認/却下/日時変更/キャンセルを行ったログインユーザー）。過去データは空＝記録なし。
  processedByName?: string;
  processedByEmail?: string;
  processedAt?: string | null;
  createdAt: string;
}

/** 開始・終了時間が入っていればそちらを優先（旧データは preferredTime を表示） */
function timeLabel(res: Reservation): string {
  return res.startTime && res.endTime ? `${res.startTime}〜${res.endTime}` : res.preferredTime;
}

export default function AdminPage() {
  const [properties, setProperties] = useState<Property[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'properties' | 'reservations' | 'calendar' | 'keyboxes' | 'manual'>('properties');

  // 物件一覧のワード検索（物件名・住所の部分一致）。入力は即時反映しつつ、
  // 描画負荷を抑えるため 200ms の debounce を挟んで絞り込みに用いる。
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 200);
    return () => clearTimeout(t);
  }, [search]);

  // NFKC正規化＋小文字化で、全角/半角・大文字/小文字の違いを可能な範囲で無視して比較する。
  const normalizeForSearch = (s: string) => s.normalize('NFKC').toLowerCase();
  const query = normalizeForSearch(debouncedSearch.trim());

  // ステータス別の絞り込み（販売状況／公開設定／内見状況／売却済み）。既定は売却済みを除外。
  const [fSales, setFSales] = useState<'すべて' | '販売中' | '申込あり' | '契約済み' | '募集停止'>('すべて');
  const [fPublish, setFPublish] = useState<'すべて' | '公開' | '非公開'>('すべて');
  const [fViewing, setFViewing] = useState<'すべて' | '内見可能' | '内見不可'>('すべて');
  const [fSold, setFSold] = useState<'exclude' | 'only'>('exclude');
  // 仕入決済前（既存のラジオ=isAcquisitionPending フラグで絞り込み。新規項目は作らない）
  const [fAcq, setFAcq] = useState<'すべて' | '該当のみ'>('すべて');

  const filteredProperties = properties.filter((p) => {
    const isSold = Boolean(p.soldAt);
    // 売却済み: 既定(exclude)は除外、only は売却済みのみ
    if (fSold === 'exclude' && isSold) return false;
    if (fSold === 'only' && !isSold) return false;
    // 販売状況
    if (fSales !== 'すべて' && p.salesStatus !== fSales) return false;
    // 公開設定
    if (fPublish === '公開' && !p.isPublished) return false;
    if (fPublish === '非公開' && p.isPublished) return false;
    // 内見状況（内見可能 / それ以外=内見不可 の2分類）
    if (fViewing === '内見可能' && p.viewingStatus !== '内見可能') return false;
    if (fViewing === '内見不可' && p.viewingStatus === '内見可能') return false;
    // 仕入決済前（該当のみ）
    if (fAcq === '該当のみ' && !p.isAcquisitionPending) return false;
    // 物件名・住所の検索
    if (query && !(normalizeForSearch(p.name).includes(query) || normalizeForSearch(p.address).includes(query))) return false;
    return true;
  });

  // 固定領域（タイトル+タブ）を上部ヘッダー直下に貼り付けたうえで、一覧テーブルだけを内部スクロールさせる。
  // テーブル領域の高さ =「ビューポート高 - テーブル領域の上端位置」で算出し、固定領域と重ならず画面内に収める。
  // 固定領域の高さはレスポンシブで変わるため、テーブル領域の実際の上端を測って追従させる。
  const stickyTopRef = useRef<HTMLDivElement>(null);
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const [scrollAreaTop, setScrollAreaTop] = useState(240);
  useEffect(() => {
    const update = () => {
      const el = scrollAreaRef.current;
      if (!el) return;
      // ページ未スクロール時の上端位置（= 固定領域の下端）を求める
      const top = el.getBoundingClientRect().top + window.scrollY;
      setScrollAreaTop(top);
    };
    update();
    const ro = new ResizeObserver(update);
    if (stickyTopRef.current) ro.observe(stickyTopRef.current);
    window.addEventListener('resize', update);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [loading, activeTab]);

  // モーダル・編集状態
  const [editingProperty, setEditingProperty] = useState<Property | null>(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [selectedReservationForMail, setSelectedReservationForMail] = useState<Reservation | null>(null);
  // ステータス更新の多重発火を防ぐ（連打・ネットワーク遅延中の二度押しによるメール重複送信の防止）
  const [updatingResId, setUpdatingResId] = useState<string | null>(null);
  const updatingRef = useRef(false);
  // 操作履歴モーダルの対象（予約／手動予約）
  const [historyTarget, setHistoryTarget] = useState<{ type: 'reservation' | 'internalBooking'; id: string; title: string } | null>(null);

  // 新規登録フォーム用State
  const [newProp, setNewProp] = useState<Omit<Property, 'id' | 'lastUpdatedBy' | 'updatedAt'>>({
    name: '',
    address: '',
    fullAddress: '',
    salesStatus: '販売中',
    isAcquisitionPending: false,
    viewingStatus: '内見可能',
    viewingStartDate: '',
    isPublished: true,
    hasKeyBox: '',
    keyBoxNumber: '',
    unlockCode: '',
    setupLocation: '',
    hasSlippers: '',
    hasSignboard: '',
    notes: '',
    internalMemo: '',
    salesRepEmail: '',
    documentUrl: '',
    youtubeUrl: '',
    panoramaUrl: ''
  });

  const refreshData = async () => {
    try {
      const [propsRes, resRes] = await Promise.all([
        fetch('/api/properties'),
        fetch('/api/reservations')
      ]);
      if (propsRes.ok && resRes.ok) {
        const propsData = await propsRes.json();
        const resData = await resRes.json();
        setProperties(propsData);
        setReservations(resData);
      }
    } catch (err) {
      console.error('Failed to fetch admin data:', err);
    }
  };

  // データ読み込み
  useEffect(() => {
    refreshData().then(() => setLoading(false));
  }, []);

  // 物件アラート判定
  const getPropertyAlerts = (prop: Property) => {
    const alerts: string[] = [];
    if (!prop.hasKeyBox) {
      alerts.push('キーボックス未設定');
    } else if (prop.hasKeyBox === 'あり') {
      if (!prop.keyBoxNumber.trim()) alerts.push('キーボックス番号未入力');
      if (!prop.unlockCode.trim()) alerts.push('鍵解除番号未入力');
      if (!prop.setupLocation.trim()) alerts.push('鍵設置場所未入力');
    }
    if (!prop.hasSlippers) {
      alerts.push('スリッパ未設定');
    }
    if (!prop.hasSignboard) {
      alerts.push('売り看板未設定');
    }
    return alerts;
  };

  // 物件登録処理
  const handleAddPropertySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProp.name || !newProp.address) {
      alert('物件名、住所は必須項目です。');
      return;
    }

    try {
      const res = await fetch('/api/properties', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newProp)
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error || 'Failed to create property');
      }
      await refreshData();

      // フォーム初期化
      setNewProp({
        name: '',
        address: '',
        fullAddress: '',
        salesStatus: '販売中',
        isAcquisitionPending: false,
        viewingStatus: '内見可能',
        viewingStartDate: '',
        isPublished: true,
        hasKeyBox: '',
        keyBoxNumber: '',
        unlockCode: '',
        setupLocation: '',
        hasSlippers: '',
        hasSignboard: '',
        notes: '',
        internalMemo: '',
        salesRepEmail: '',
        documentUrl: '',
        youtubeUrl: '',
        panoramaUrl: ''
      });
      setIsAddModalOpen(false);
    } catch (err) {
      console.error(err);
      alert(err instanceof Error ? err.message : '物件の追加に失敗しました。');
    }
  };

  // 物件更新処理
  const handleEditPropertySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProperty) return;
    if (!editingProperty.name || !editingProperty.address) {
      alert('物件名、住所は必須項目です。');
      return;
    }

    try {
      const res = await fetch(`/api/properties/${editingProperty.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editingProperty)
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error || 'Failed to update property');
      }
      await refreshData();
      setEditingProperty(null);
    } catch (err) {
      console.error(err);
      alert(err instanceof Error ? err.message : '物件の更新に失敗しました。');
    }
  };

  // 物件削除処理
  const handleDeleteProperty = async (id: string) => {
    if (!confirm('この物件を削除しますか？\n紐づく内見予約・社内予定もすべて削除され、元に戻せません。')) return;

    try {
      const res = await fetch(`/api/properties/${id}`, {
        method: 'DELETE'
      });
      if (!res.ok) {
        throw new Error('Failed to delete property');
      }
      await refreshData();
      setEditingProperty(null);
    } catch (err) {
      console.error(err);
      alert('物件の削除に失敗しました。');
    }
  };

  // 売却済み化（物理削除せず保管）。登録備品がある物件は回収確認モーダルを挟む。
  const [sellingProperty, setSellingProperty] = useState<Property | null>(null);
  const [soldBusy, setSoldBusy] = useState(false);
  // 備品ごとの回収状況の選択（true=回収済み / false=未回収）。初期は未選択。
  const [soldChoices, setSoldChoices] = useState<Record<string, boolean>>({});
  // キーボックス回収済み時の保管場所（4F初期／その他は自由入力）
  const [soldKbLoc, setSoldKbLoc] = useState<'4F' | 'その他'>('4F');
  const [soldKbLocText, setSoldKbLocText] = useState('');
  const openSold = (prop: Property) => { setSoldChoices({}); setSoldKbLoc('4F'); setSoldKbLocText(''); setSellingProperty(prop); };
  /** その物件に登録されている備品（回収確認の対象）を列挙 */
  const soldItems = (p: Property): string[] => {
    const n = (p.keyBoxNumber ?? '').trim();
    const items: string[] = [];
    // キーボックスが設置されていれば自社・他社(金)に関わらず確認対象（番号なし=空/00のみ除外）
    if (p.hasKeyBox === 'あり' && n !== '' && n !== '00') items.push('キーボックス');
    if (p.hasSlippers === 'あり') items.push('スリッパ');
    if (p.hasSignboard === 'あり') items.push('売り看板');
    return items;
  };
  /** 売却対象物件のキーボックスが他社所有（金）か */
  const soldKbIsOther = (p: Property): boolean => (p.keyBoxNumber ?? '').trim() === '金';
  const confirmSold = async () => {
    if (!sellingProperty || soldBusy) return;
    setSoldBusy(true);
    try {
      const keyboxLocation = soldKbLoc === '4F' ? '4F' : soldKbLocText.trim();
      const res = await fetch(`/api/properties/${sellingProperty.id}/sold`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recoveries: soldChoices, keyboxLocation }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => null);
        alert(d?.error || '売却済みへの変更に失敗しました。');
        return;
      }
      await refreshData();
      setSellingProperty(null);
      setEditingProperty(null);
    } finally {
      setSoldBusy(false);
    }
  };
  // 売却済みの解除（誤操作時の復元）
  const handleUnsold = async (id: string) => {
    if (!confirm('売却済みを解除して通常の物件に戻します。\n（公開状況は非公開のままです。必要に応じて公開に変更してください）\nよろしいですか？')) return;
    try {
      const res = await fetch(`/api/properties/${id}/sold`, { method: 'DELETE' });
      if (!res.ok) throw new Error('failed');
      await refreshData();
      setEditingProperty(null);
    } catch {
      alert('売却済みの解除に失敗しました。');
    }
  };
  // 予約ステータス更新 (承認/却下/キャンセル)
  //   承認済 … 内見確定（メール・カレンダー登録）
  //   却下   … 弊社都合で受けられない
  //   キャンセル … 仲介会社からのキャンセル連絡
  // ※日時変更（時間だけ変更）は社内カレンダーの日時変更フォームから行う。
  const handleUpdateStatus = async (resId: string, status: '承認済' | '却下' | 'キャンセル') => {
    // 多重発火の防止：処理中は後続のクリックを無視する（ref は再レンダリングを待たず即座に効く）。
    if (updatingRef.current) return;
    updatingRef.current = true;
    setUpdatingResId(resId);
    try {
      const res = await fetch(`/api/reservations/${resId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        // 409（重複）はサーバーが返す重複内容をそのまま表示する
        alert(data?.error || 'ステータスの更新に失敗しました。');
        return;
      }
      await refreshData();

      if (status === '承認済') {
        setSelectedReservationForMail(data);
      }
    } catch (err) {
      console.error(err);
      alert('ステータスの更新に失敗しました。');
    } finally {
      updatingRef.current = false;
      setUpdatingResId(null);
    }
  };

  // 予約データ削除（テストデータの整理用）
  const handleDeleteReservation = async (resId: string, label: string) => {
    if (!confirm(`予約データを削除します。\n\n【${label}】\n\nこの操作は取り消せません。よろしいですか？`)) return;

    try {
      const res = await fetch(`/api/reservations/${resId}`, {
        method: 'DELETE'
      });
      if (!res.ok) {
        throw new Error('Failed to delete reservation');
      }
      await refreshData();
    } catch (err) {
      console.error(err);
      alert('予約の削除に失敗しました。');
    }
  };

  const getPropertyForReservation = (propertyId: string) => {
    return properties.find(p => p.id === propertyId);
  };

  if (loading) {
    return (
      <div className="flex-1 bg-slate-50 text-slate-800 flex items-center justify-center min-h-[70vh]">
        <p className="text-slate-500 text-sm animate-pulse font-medium">読み込み中...</p>
      </div>
    );
  }

  return (
    <div className="flex-1 bg-slate-50 text-slate-805 p-4 sm:p-6 lg:p-8">
      <div className="max-w-7xl mx-auto space-y-6">

        {/* 固定領域: 上部ヘッダー(h-16=64px)の直下に貼り付き、下の一覧だけがスクロールする。
            背景を bg-slate-50（ページ背景と同色・不透明）にし、一覧が透けないようにする。 */}
        <div ref={stickyTopRef} className="sticky top-16 z-40 bg-slate-50 space-y-6 pt-1 pb-3">

        {/* Title & Actions */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-slate-200 pb-5">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 flex items-center gap-2">
              <span>🏢</span> 物件現況・内見受付管理
            </h1>
            <p className="text-slate-500 text-sm mt-1 font-medium">
              社内の鍵・備品の管理と、仲介会社からの内見予約をコントロールします。
            </p>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={() => setIsAddModalOpen(true)}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-md shadow-indigo-600/10 transition-all duration-200"
            >
              ➕ 新規物件登録
            </button>
          </div>
        </div>

        {/* Tab Switcher（左：タブ／右：物件検索窓）。狭い画面では折り返す。 */}
        <div className="flex flex-wrap items-center gap-y-1 border-b border-slate-200 bg-white rounded-t-xl px-2 shadow-sm">
          <button
            onClick={() => setActiveTab('properties')}
            className={`px-5 py-4 text-sm font-bold border-b-2 transition-all duration-200 ${
              activeTab === 'properties'
                ? 'border-indigo-600 text-indigo-600'
                : 'border-transparent text-slate-400 hover:text-slate-650'
            }`}
          >
            📋 物件管理（現況・備品）
            {properties.some(p => getPropertyAlerts(p).length > 0) && (
              <span className="ml-2 px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-rose-600 text-white">
                !
              </span>
            )}
          </button>
          <button
            onClick={() => setActiveTab('reservations')}
            className={`px-5 py-4 text-sm font-bold border-b-2 transition-all duration-200 ${
              activeTab === 'reservations'
                ? 'border-indigo-600 text-indigo-600'
                : 'border-transparent text-slate-400 hover:text-slate-650'
            }`}
          >
            📬 内見予約承認待ち
            {reservations.filter(r => r.status === '未承認').length > 0 && (
              <span className="ml-2 px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-amber-500 text-slate-900">
                {reservations.filter(r => r.status === '未承認').length}
              </span>
            )}
          </button>
          <button
            onClick={() => setActiveTab('calendar')}
            className={`px-5 py-4 text-sm font-bold border-b-2 transition-all duration-200 ${
              activeTab === 'calendar'
                ? 'border-indigo-600 text-indigo-600'
                : 'border-transparent text-slate-400 hover:text-slate-650'
            }`}
          >
            🗓️ 内見カレンダー（社内）
          </button>
          <button
            onClick={() => setActiveTab('keyboxes')}
            className={`px-5 py-4 text-sm font-bold border-b-2 transition-all duration-200 ${
              activeTab === 'keyboxes'
                ? 'border-indigo-600 text-indigo-600'
                : 'border-transparent text-slate-400 hover:text-slate-650'
            }`}
          >
            🔑 キーボックス在庫
          </button>
          <button
            onClick={() => setActiveTab('manual')}
            className={`px-5 py-4 text-sm font-bold border-b-2 transition-all duration-200 ${
              activeTab === 'manual'
                ? 'border-indigo-600 text-indigo-600'
                : 'border-transparent text-slate-400 hover:text-slate-650'
            }`}
          >
            📖 利用マニュアル
          </button>

          {/* 物件管理タブのときのみ、タブ右側に物件名・住所のワード検索窓を表示 */}
          {activeTab === 'properties' && (
            <div className="ml-auto my-2 pr-1">
              <div className="relative w-[280px] max-w-full">
                {/* 虫眼鏡アイコン（左） */}
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none">
                  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="11" cy="11" r="7" />
                    <line x1="21" y1="21" x2="16.65" y2="16.65" />
                  </svg>
                </span>
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="物件名・住所で検索"
                  aria-label="物件名・住所で検索"
                  className="w-full pl-9 pr-8 py-2 text-sm rounded-lg border border-slate-250 bg-slate-50 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    aria-label="検索をクリア"
                    title="クリア"
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-5 h-5 flex items-center justify-center rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-200 transition-colors"
                  >
                    ✕
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        </div>{/* /固定領域 */}

        {/* 1. 物件管理タブ */}
        {activeTab === 'properties' && (
          <div className="bg-white border border-slate-200 rounded-b-xl overflow-hidden shadow-md">
            {/* ステータス別の絞り込み。順番は登録画面と統一（① 公開設定 ② 販売状況 ③ 内見状況）。
                各項目の高さ・間隔を揃え、横に間延びしないよう左寄せ＋件数のみ右端。スマホでは折り返す。 */}
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center gap-x-3 gap-y-2">
              <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-500">
                公開
                <select value={fPublish} onChange={(e) => setFPublish(e.target.value as any)}
                  className="h-9 rounded-lg border border-slate-250 bg-white pl-2.5 pr-7 text-xs font-medium text-slate-800 focus:outline-none focus:border-indigo-500">
                  <option value="すべて">すべて</option>
                  <option value="公開">公開</option>
                  <option value="非公開">非公開</option>
                </select>
              </label>
              <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-500">
                販売
                <select value={fSales} onChange={(e) => setFSales(e.target.value as any)}
                  className="h-9 rounded-lg border border-slate-250 bg-white pl-2.5 pr-7 text-xs font-medium text-slate-800 focus:outline-none focus:border-indigo-500">
                  <option value="すべて">すべて</option>
                  <option value="販売中">販売中</option>
                  <option value="申込あり">申込あり</option>
                  <option value="契約済み">契約済み</option>
                  <option value="募集停止">募集停止</option>
                </select>
              </label>
              <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-500">
                内見
                <select value={fViewing} onChange={(e) => setFViewing(e.target.value as any)}
                  className="h-9 rounded-lg border border-slate-250 bg-white pl-2.5 pr-7 text-xs font-medium text-slate-800 focus:outline-none focus:border-indigo-500">
                  <option value="すべて">すべて</option>
                  <option value="内見可能">内見可能</option>
                  <option value="内見不可">内見不可</option>
                </select>
              </label>
              <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-500">
                仕入
                <select value={fAcq} onChange={(e) => setFAcq(e.target.value as any)}
                  className="h-9 rounded-lg border border-slate-250 bg-white pl-2.5 pr-7 text-xs font-medium text-slate-800 focus:outline-none focus:border-indigo-500">
                  <option value="すべて">すべて</option>
                  <option value="該当のみ">仕入決済前のみ</option>
                </select>
              </label>
              {/* 売却済み: 通常は除外 / 売却済みのみ（コンパクトなトグル） */}
              <div className="flex items-center h-9 gap-0.5 bg-slate-100 p-1 rounded-lg border border-slate-200">
                <button type="button" onClick={() => setFSold('exclude')}
                  className={`px-2.5 h-full rounded-md text-[11px] font-bold transition-colors ${fSold === 'exclude' ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
                  通常
                </button>
                <button type="button" onClick={() => setFSold('only')}
                  className={`px-2.5 h-full rounded-md text-[11px] font-bold transition-colors ${fSold === 'only' ? 'bg-white text-rose-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
                  売却済み
                </button>
              </div>
              <span className="ml-auto text-xs font-bold text-slate-500 tabular-nums">
                {filteredProperties.length} 件{fSold === 'only' ? '（売却済み）' : ''}
              </span>
            </div>
            {/* 一覧だけを内部スクロールさせる領域。高さは「ビューポート - 固定領域の下端」で算出し、
                固定領域の直下からビューポート下端までに収める。横は overflow-x で従来どおりスクロール可能。 */}
            <div ref={scrollAreaRef} className="overflow-auto" style={{ maxHeight: `calc(100vh - ${scrollAreaTop}px - 16px)` }}>
              <table className="min-w-full divide-y divide-slate-200 text-left">
                {/* 表ヘッダーは内部スクロール領域の最上部(top:0)に貼り付く＝固定領域の直下で重ならない */}
                <thead className="bg-slate-50 text-slate-505 text-xs font-bold uppercase tracking-wider sticky top-0 z-30 shadow-sm [&>tr>th]:bg-slate-50">
                  <tr>
                    {/* 物件名は一覧で最重要。最小幅を確保し、狭幅時は潰さず横スクロールへ回す。 */}
                    <th className="px-6 py-4 min-w-[260px]">物件名 / 住所</th>
                    <th className="px-4 py-4">公開状況</th>
                    <th className="px-4 py-4">販売状況</th>
                    <th className="px-4 py-4">内見状況</th>
                    <th className="px-4 py-4">鍵管理</th>
                    <th className="px-4 py-4">備品</th>
                    <th className="px-4 py-4">公開資料</th>
                    <th className="px-6 py-4 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredProperties.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-6 py-16 text-center text-slate-500 text-sm font-medium">
                        該当する物件がありません
                      </td>
                    </tr>
                  ) : filteredProperties.map((prop) => {
                    const hasAlert = getPropertyAlerts(prop).length > 0;
                    return (
                      <tr 
                        key={prop.id} 
                        className={`hover:bg-slate-50/50 transition-colors ${
                          hasAlert ? 'bg-rose-500/[0.02] hover:bg-rose-500/[0.04]' : ''
                        }`}
                      >
                        {/* 物件名 / 住所（最小幅を確保して1文字ずつの折り返しを防ぐ） */}
                        <td className="px-6 py-4 min-w-[260px] align-top">
                          <div className="font-bold text-slate-800 break-words">{prop.name}</div>
                          <div className="text-slate-500 text-xs mt-0.5 break-words">📍 {prop.address}</div>
                          {prop.internalMemo && (
                            <div className="text-[11px] text-slate-550 mt-1 bg-slate-50 px-2 py-1 rounded border border-slate-200 inline-block">
                              🔒 社内メモ: {prop.internalMemo}
                            </div>
                          )}
                          {/* 枝番の入力漏れ警告。これだけは他の列に表示が無く、
                              気付かないと内見承認後に仲介会社から電話で枝番を聞かれるため例外的に出す。
                              公開用住所が丁目止まりで、かつ枝番込み住所も未入力の場合のみ。 */}
                          {prop.isPublished && !prop.soldAt && !prop.fullAddress && lacksBranchNumber(prop.address) && (
                            <div className="text-[11px] text-rose-700 font-bold mt-1 bg-rose-50 px-2 py-1 rounded border border-rose-200 inline-block">
                              ⚠ 枝番が未入力（内見承認時に案内できません）
                            </div>
                          )}
                          {/* 注意：物件名下のその他の未入力アラートラベルは一覧では非表示。
                              各列（鍵管理・スリッパ・売り看板）の状態表示で確認できるため重複を排除。 */}
                        </td>

                        {/* 公開状況 */}
                        <td className="px-4 py-4 whitespace-nowrap">
                          <div className="flex flex-col gap-1 items-start">
                            {prop.soldAt ? (
                              <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-rose-600 text-white">
                                売却済み
                              </span>
                            ) : prop.isPublished ? (
                              <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200">
                                公開中
                              </span>
                            ) : (
                              <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-slate-100 text-slate-500 border border-slate-200">
                                非公開
                              </span>
                            )}
                            {prop.isAcquisitionPending && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-orange-100 text-orange-800 border border-orange-300">
                                仕入決済前
                              </span>
                            )}
                          </div>
                        </td>

                        {/* 販売状況 */}
                        <td className="px-4 py-4 whitespace-nowrap">
                          <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                            prop.salesStatus === '販売中' ? 'bg-sky-50 text-sky-700 border border-sky-200' :
                            prop.salesStatus === '申込あり' ? 'bg-amber-50 text-amber-700 border border-amber-250' :
                            prop.salesStatus === '契約済み' ? 'bg-slate-100 text-slate-600 border border-slate-200' :
                            prop.salesStatus === '募集停止' ? 'bg-rose-50 text-rose-700 border border-rose-200' :
                            'bg-slate-100 text-slate-600 border border-slate-200'
                          }`}>
                            {prop.salesStatus}
                          </span>
                        </td>

                        {/* 内見状況 */}
                        <td className="px-4 py-4 whitespace-nowrap">
                          <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                            // 非公開×内見可能は「公開後内見可能」として落ち着いた色で表示（強く予約可能に見せない）
                            (!prop.isPublished && prop.viewingStatus === '内見可能') ? 'bg-slate-100 text-slate-600 border border-slate-300' :
                            prop.viewingStatus === '内見可能' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' :
                            prop.viewingStatus === 'リフォーム後の予約受付中' ? 'bg-indigo-50 text-indigo-700 border border-indigo-200' :
                            prop.viewingStatus === 'リフォーム中' ? 'bg-orange-50 text-orange-700 border border-orange-200' :
                            prop.viewingStatus === '解体中' ? 'bg-stone-200 text-stone-700 border border-stone-300' :
                            'bg-rose-50 text-rose-700 border border-rose-200'
                          }`}>
                            {(!prop.isPublished && prop.viewingStatus === '内見可能') ? '公開後内見可能' : prop.viewingStatus}
                          </span>
                          {prop.viewingStartDate && (
                            <div className="mt-1 text-[10px] font-bold text-orange-600 whitespace-nowrap">
                              {formatViewingSlash(prop.viewingStartDate)}～予約可
                            </div>
                          )}
                        </td>

                        {/* 鍵管理 */}
                        <td className="px-4 py-4 whitespace-nowrap">
                          {!prop.hasKeyBox ? (
                            <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 text-[11px] font-bold">
                              未設定
                            </span>
                          ) : prop.hasKeyBox === 'あり' ? (
                            <div className="space-y-0.5 text-xs">
                              <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold inline-block mb-1">
                                KBあり
                              </span>
                              {prop.unlockCode ? (
                                <div className="text-slate-700 font-mono font-semibold">管理番号: {prop.keyBoxNumber} / 解除: {prop.unlockCode}</div>
                              ) : (
                                <div className="text-rose-600 font-extrabold">❌ 解除番号未入力</div>
                              )}
                              {prop.setupLocation ? (
                                <div className="text-slate-500 text-[11px] truncate max-w-[150px]">{prop.setupLocation}</div>
                              ) : (
                                <div className="text-rose-600 font-extrabold">❌ 設置場所未入力</div>
                              )}
                            </div>
                          ) : (
                            <span className="px-2 py-1 rounded bg-slate-100 text-slate-500 text-xs">
                              なし
                            </span>
                          )}
                        </td>

                        {/* 備品（スリッパ / 売り看板）あり・なし・未設定を2行でコンパクト表示 */}
                        <td className="px-4 py-4 whitespace-nowrap">
                          <div className="space-y-1 text-[11px]">
                            {([
                              { label: 'スリッパ', v: prop.hasSlippers },
                              { label: '看板', v: prop.hasSignboard },
                            ] as const).map((it) => (
                              <div key={it.label} className="flex items-center gap-1.5">
                                <span className="inline-block w-12 text-slate-500 font-medium">{it.label}</span>
                                {it.v === 'あり' ? (
                                  <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold">あり</span>
                                ) : it.v === 'なし' ? (
                                  <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-500 border border-slate-200">なし</span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 font-bold">未設定</span>
                                )}
                              </div>
                            ))}
                          </div>
                        </td>

                        {/* 公開資料（詳細資料 / ルームツアー動画 / 360°カメラのURL登録有無）
                            判定は公開側カードと同じく、各URL文字列が非空かどうかで「あり／なし」を出し分ける。
                            表示のみで編集不可。編集は「現況更新」画面で行う。 */}
                        <td className="px-4 py-4 whitespace-nowrap">
                          <div className="space-y-0.5 text-[11px] leading-tight">
                            {([
                              { label: '資料', has: Boolean(prop.documentUrl) },
                              { label: '動画', has: Boolean(prop.youtubeUrl) },
                              { label: '360°', has: Boolean(prop.panoramaUrl) },
                            ] as const).map((item) => (
                              <div key={item.label} className="flex items-center gap-1.5">
                                <span className="inline-block w-8 text-slate-500 font-medium">{item.label}</span>
                                {item.has ? (
                                  <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold">
                                    あり
                                  </span>
                                ) : (
                                  <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-400">
                                    なし
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        </td>

                        {/* 操作 */}
                        <td className="px-6 py-4 whitespace-nowrap text-right text-xs">
                          <button
                            onClick={() => setEditingProperty(prop)}
                            className="px-3.5 py-1.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-250 transition-colors font-bold shadow-sm"
                          >
                            現況更新
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 2. 内見予約承認待ちタブ */}
        {activeTab === 'reservations' && (
          <div className="bg-white border border-slate-200 rounded-b-xl overflow-hidden shadow-md">
            {/* 横スクロールバーを画面下端に追従表示（一覧の途中でも横移動できる） */}
            <StickyHScroll className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left">
                <thead className="bg-slate-50 text-slate-505 text-xs font-bold uppercase tracking-wider">
                  <tr>
                    <th className="px-6 py-4">申込日時</th>
                    <th className="px-6 py-4">対象物件</th>
                    <th className="px-6 py-4">仲介業者 / 担当者</th>
                    <th className="px-6 py-4">内見希望日時</th>
                    <th className="px-6 py-4">ステータス</th>
                    <th className="px-6 py-4 text-right">アクション</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {reservations.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-6 py-12 text-center text-slate-400">
                        現在届いている内見予約申込みはありません。
                      </td>
                    </tr>
                  ) : (
                    reservations.map((res) => {
                      return (
                        <tr key={res.id} className="hover:bg-slate-50/50 transition-colors">
                          <td className="px-6 py-4 whitespace-nowrap text-xs text-slate-555 font-medium">
                            {new Date(res.createdAt).toLocaleString('ja-JP')}
                          </td>
                          <td className="px-6 py-4">
                            <div className="font-bold text-slate-800">{res.propertyName}</div>
                            <div className="text-xs text-slate-500 mt-1 font-mono">ID: {res.id}</div>
                          </td>
                          <td className="px-6 py-4">
                            <div className="font-bold text-slate-800">{res.companyName}</div>
                            <div className="text-slate-600 text-xs mt-0.5">{res.agentName} 様</div>
                            {/* 会社代表番号・担当者携帯番号・名刺（申込時に取得） */}
                            <div className="mt-1.5 space-y-0.5 text-xs">
                              <div className="text-slate-600">
                                <span className="text-slate-400">会社</span>{' '}
                                <span className="font-mono font-semibold">{res.phone || '（未入力）'}</span>
                              </div>
                              <div className="text-slate-600">
                                <span className="text-slate-400">担当</span>{' '}
                                {res.mobilePhone ? (
                                  <span className="font-mono font-semibold">{res.mobilePhone}</span>
                                ) : (
                                  <span className="text-amber-600 font-bold">（未入力）</span>
                                )}
                              </div>
                              <div className="text-slate-500 font-mono">{res.email}</div>
                            </div>
                            <div className="mt-2">
                              {res.hasCard ? (
                                <a
                                  href={`/api/reservations/${res.id}/card`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title={res.cardFileName}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-bold transition-colors"
                                >
                                  💳 名刺を見る（{cardKindLabel(res.cardMimeType)}）
                                </a>
                              ) : (
                                <span className="inline-block px-2.5 py-1 rounded bg-slate-100 text-slate-500 text-[11px]">
                                  名刺なし
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap">
                            <div className="text-slate-800 font-bold">{res.preferredDate}</div>
                            <div className="text-slate-500 text-xs font-mono">{timeLabel(res)}</div>
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap">
                            <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                              res.status === '承認済' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' :
                              res.status === '日時変更' ? 'bg-indigo-50 text-indigo-700 border border-indigo-200' :
                              res.status === '未承認' ? 'bg-amber-50 text-amber-700 border border-amber-250' :
                              res.status === 'キャンセル' ? 'bg-slate-100 text-slate-600 border border-slate-300' :
                              'bg-rose-50 text-rose-700 border border-rose-200'
                            }`}>
                              {res.status === '未承認' ? '承認待ち' : res.status}
                            </span>
                            {/* 処理済み（未承認以外）の予約は最終処理者を表示。過去データは「記録なし」。 */}
                            {res.status !== '未承認' && (
                              <div className="mt-1.5 text-[11px] leading-tight">
                                {res.processedAt ? (
                                  <>
                                    <div className="text-slate-600 font-bold">
                                      処理：{res.processedByName || res.processedByEmail || '記録なし'}
                                    </div>
                                    <div className="text-slate-400 font-mono">
                                      {new Date(res.processedAt).toLocaleString('ja-JP')}
                                    </div>
                                  </>
                                ) : (
                                  <div className="text-slate-400">処理担当者：記録なし</div>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap text-right text-xs space-x-2 space-y-1">
                            {(res.status === '未承認' || res.status === '日時変更') && (
                              <button
                                onClick={() => {
                                  const action = res.status === '日時変更'
                                    ? 'この内見を承認し、申込者へ新しい日時での確定メールを送信します。'
                                    : 'この内見を承認し、申込者へ鍵情報の確定メールを送信します。';
                                  if (confirm(`${action}\n\n【${res.propertyName}／${res.companyName} ${res.agentName} 様（${res.preferredDate} ${timeLabel(res)}）】\n\n承認してよろしいですか？`)) {
                                    handleUpdateStatus(res.id, '承認済');
                                  }
                                }}
                                disabled={updatingResId !== null}
                                className="px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-sm transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                              >
                                {updatingResId === res.id
                                  ? '処理中...'
                                  : res.status === '日時変更'
                                    ? '承認・新日時を通知'
                                    : '承認・鍵通知'}
                              </button>
                            )}
                            {(res.status === '承認済' || res.status === '日時変更') && (
                              <button
                                onClick={() => setSelectedReservationForMail(res)}
                                className="px-2.5 py-1.5 rounded bg-white hover:bg-slate-50 text-indigo-600 border border-slate-250 shadow-sm transition-colors font-bold"
                              >
                                ✉️ メール確認
                              </button>
                            )}
                            {/* キャンセル（仲介都合）／却下（弊社都合）はアクティブな予約のみ */}
                            {['未承認', '承認済', '日時変更'].includes(res.status) && (
                              <>
                                <button
                                  onClick={() => { if (confirm(`仲介会社からのキャンセルとして「キャンセル」にします。\n履歴は残ります。よろしいですか？`)) handleUpdateStatus(res.id, 'キャンセル'); }}
                                  disabled={updatingResId !== null}
                                  className="px-2.5 py-1.5 rounded bg-white hover:bg-amber-50 text-amber-700 border border-amber-200 shadow-sm transition-colors font-bold disabled:opacity-60 disabled:cursor-not-allowed"
                                >
                                  キャンセル
                                </button>
                                <button
                                  onClick={() => { if (confirm(`弊社都合で受けられないため「却下」にします。\n履歴は残ります。よろしいですか？`)) handleUpdateStatus(res.id, '却下'); }}
                                  disabled={updatingResId !== null}
                                  className="px-2.5 py-1.5 rounded bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 shadow-sm transition-colors font-bold disabled:opacity-60 disabled:cursor-not-allowed"
                                >
                                  却下
                                </button>
                              </>
                            )}
                            <button
                              onClick={() => setHistoryTarget({ type: 'reservation', id: res.id, title: `${res.propertyName}／${res.companyName} ${res.agentName} 様` })}
                              title="この予約の操作履歴を表示します"
                              className="px-2.5 py-1.5 rounded bg-white hover:bg-slate-50 text-slate-600 border border-slate-250 shadow-sm transition-colors font-bold"
                            >
                              🕓 履歴
                            </button>
                            <button
                              onClick={() => handleDeleteReservation(res.id, `${res.companyName} / ${res.agentName} 様 (${res.preferredDate})`)}
                              title="この予約データを削除します"
                              className="px-2.5 py-1.5 rounded bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 shadow-sm transition-colors font-bold"
                            >
                              🗑 削除
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </StickyHScroll>
          </div>
        )}

        {/* 3. 社内用 内見カレンダータブ */}
        {activeTab === 'calendar' && (
          <CalendarTab properties={properties.map(p => ({ id: p.id, name: p.name, address: p.address, viewingStartDate: p.viewingStartDate }))} />
        )}

        {/* 4. キーボックス在庫タブ */}
        {activeTab === 'keyboxes' && <KeyBoxTab />}

        {/* 5. 利用マニュアルタブ */}
        {activeTab === 'manual' && <ManualTab />}

      </div>

      {/* --- モーダル: 新規物件登録 --- */}
      {isAddModalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden shadow-2xl animate-in fade-in zoom-in-95 duration-200">
            <div className="bg-slate-50 px-6 py-4 border-b border-slate-200 flex justify-between items-center">
              <h3 className="text-lg font-bold text-slate-800">🏢 新規物件の登録</h3>
              <button 
                onClick={() => setIsAddModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 text-2xl font-bold"
              >
                &times;
              </button>
            </div>
            
            <form onSubmit={handleAddPropertySubmit} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
              
              <div className="grid grid-cols-2 gap-4">
                <div className="col-span-2">
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">物件名 <span className="text-rose-500">*</span></label>
                  <input
                    type="text"
                    required
                    placeholder="例：渋谷ファーストレジデンス 502号室"
                    className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                    value={newProp.name}
                    onChange={e => setNewProp({...newProp, name: e.target.value})}
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">住所（公開用） <span className="text-rose-500">*</span></label>
                  <input
                    type="text"
                    required
                    placeholder="例：東京都渋谷区宇田川町1丁目"
                    className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                    value={newProp.address}
                    onChange={e => setNewProp({...newProp, address: e.target.value})}
                  />
                  <p className="text-xs text-slate-500 mt-1">物件一覧など、誰でも見える場所に表示されます。枝番を伏せる場合はここを丁目までにします。</p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-4">
                <div className="col-span-3">
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">
                    枝番込みの住所（住居表示）
                  </label>
                  <input
                    type="text"
                    placeholder="例：東京都渋谷区宇田川町1丁目1-1"
                    className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                    value={newProp.fullAddress}
                    onChange={e => setNewProp({...newProp, fullAddress: e.target.value})}
                  />
                  <p className="text-xs text-slate-500 mt-1">
                    内見を<strong>承認した仲介会社にだけ</strong>開示されます（承認メールと予約照会ページ）。
                    公開側には出ません。空欄なら上の公開用住所をそのまま案内します。
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-4">
                <div className="col-span-1">
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">公開設定</label>
                  <select
                    className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                    value={newProp.isPublished ? "true" : "false"}
                    onChange={e => setNewProp({...newProp, isPublished: e.target.value === "true"})}
                  >
                    <option value="true">公開</option>
                    <option value="false">非公開</option>
                  </select>
                </div>
                <div className="col-span-1">
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">販売状況</label>
                  <select
                    className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                    value={newProp.salesStatus}
                    onChange={e => { const v = e.target.value; setNewProp({ ...newProp, salesStatus: v, ...(v === '契約済み' ? { isPublished: false } : {}) }); }}
                  >
                    <option value="販売中">販売中</option>
                    <option value="申込あり">申込あり</option>
                    <option value="契約済み">契約済み</option>
                    <option value="募集停止">募集停止</option>
                  </select>
                </div>
                <div className="col-span-1">
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">内見状況</label>
                  <select
                    className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                    value={newProp.viewingStatus}
                    onChange={e => setNewProp({...newProp, viewingStatus: e.target.value as any})}
                  >
                    <option value="内見可能">内見可能</option>
                    <option value="リフォーム後の予約受付中">リフォーム後の予約受付中</option>
                    <option value="リフォーム中">リフォーム中</option>
                    <option value="解体中">解体中</option>
                    <option value="内見不可">内見不可</option>
                  </select>
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">内見受付開始日（任意）</label>
                  <input
                    type="date"
                    className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                    value={newProp.viewingStartDate ?? ''}
                    onChange={e => setNewProp({...newProp, viewingStartDate: e.target.value})}
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    設定すると、この日より前の内見予約を受け付けません（仲介画面でも選択不可）。未設定なら日付制限なし。
                  </p>
                </div>
                <label className="col-span-3 flex items-center gap-2 text-sm text-slate-700 font-medium">
                  <input type="checkbox" className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    checked={newProp.isAcquisitionPending}
                    onChange={e => setNewProp({ ...newProp, isAcquisitionPending: e.target.checked })} />
                  仕入決済前（決済前につき公開・販売を停止）
                </label>
              </div>

              <div className="border-t border-slate-200 pt-4 space-y-4">
                <h4 className="text-sm font-bold text-indigo-600 flex items-center gap-1.5">🔑 鍵・キーボックス管理</h4>

                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">キーボックス設置</label>
                  <select
                    className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                    value={newProp.hasKeyBox}
                    onChange={e => setNewProp({...newProp, hasKeyBox: e.target.value as any})}
                  >
                    <option value="">-- 未選択 --</option>
                    <option value="あり">あり</option>
                    <option value="なし">なし</option>
                  </select>
                </div>

                {newProp.hasKeyBox === 'あり' && (
                  <div className="grid grid-cols-2 gap-4 bg-slate-50 p-3 rounded-lg border border-slate-200">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-550 uppercase mb-1">キーボックス管理番号</label>
                      <input
                        type="text"
                        placeholder="例：1、2、3..."
                        className="w-full bg-white border border-slate-250 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-indigo-500"
                        value={newProp.keyBoxNumber}
                        onChange={e => setNewProp({...newProp, keyBoxNumber: e.target.value})}
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-550 uppercase mb-1">解除番号</label>
                      <input
                        type="text"
                        placeholder="例：4920"
                        className="w-full bg-white border border-slate-250 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-indigo-500"
                        value={newProp.unlockCode}
                        onChange={e => setNewProp({...newProp, unlockCode: e.target.value})}
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="block text-[11px] font-bold text-slate-550 uppercase mb-1">設置場所</label>
                      <input
                        type="text"
                        placeholder="例：1F集合ポストの裏"
                        className="w-full bg-white border border-slate-250 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-indigo-500"
                        value={newProp.setupLocation}
                        onChange={e => setNewProp({...newProp, setupLocation: e.target.value})}
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="border-t border-slate-200 pt-4 grid grid-cols-2 gap-4">
                <div className="col-span-2">
                  <h4 className="text-sm font-bold text-indigo-600 mb-2">📦 現地備品</h4>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">スリッパ設置</label>
                  <select
                    className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                    value={newProp.hasSlippers}
                    onChange={e => setNewProp({...newProp, hasSlippers: e.target.value as any})}
                  >
                    <option value="">-- 未選択 --</option>
                    <option value="あり">あり</option>
                    <option value="なし">なし</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">売り看板設置</label>
                  <select
                    className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                    value={newProp.hasSignboard}
                    onChange={e => setNewProp({...newProp, hasSignboard: e.target.value as any})}
                  >
                    <option value="">-- 未選択 --</option>
                    <option value="あり">あり</option>
                    <option value="なし">なし</option>
                  </select>
                </div>
              </div>

              <div className="border-t border-slate-200 pt-4 space-y-4">
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">備考 (仲介会社に公開)</label>
                  <textarea
                    rows={2}
                    placeholder="仲介会社へも見せたい案内事項を入力"
                    className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                    value={newProp.notes}
                    onChange={e => setNewProp({...newProp, notes: e.target.value})}
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">社内メモ (管理者のみ閲覧可能・完全非公開)</label>
                  <textarea
                    rows={2}
                    placeholder="社内だけで共有したいメモ・注意事項を入力"
                    className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                    value={newProp.internalMemo}
                    onChange={e => setNewProp({...newProp, internalMemo: e.target.value})}
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">👤 担当営業メールアドレス (社内のみ・非公開)</label>
                  <input
                    type="text"
                    inputMode="email"
                    placeholder="例：tanaka@tokyomf.co.jp"
                    className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                    value={newProp.salesRepEmail}
                    onChange={e => setNewProp({...newProp, salesRepEmail: e.target.value})}
                  />
                </div>
                <div className="border-t border-slate-200 pt-4 space-y-4">
                  <h4 className="text-sm font-bold text-indigo-600">🔗 公開リンク（仲介会社カードに表示）</h4>

                  {/* 詳細資料URL */}
                  <div>
                    <label className="block text-xs font-bold text-slate-500 uppercase mb-1">詳細資料URL</label>
                    <input
                      type="text"
                      inputMode="url"
                      placeholder="https://..."
                      className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                      value={newProp.documentUrl}
                      onChange={e => setNewProp({...newProp, documentUrl: e.target.value})}
                    />
                    <p className="text-[11px] text-slate-400 mt-1">詳細資料を閲覧できるURLを入力してください</p>
                  </div>

                  {/* ルームツアー動画URL */}
                  <div>
                    <label className="block text-xs font-bold text-slate-500 uppercase mb-1">ルームツアー動画URL</label>
                    <input
                      type="text"
                      inputMode="url"
                      placeholder="https://www.youtube.com/watch?v=..."
                      className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                      value={newProp.youtubeUrl}
                      onChange={e => setNewProp({...newProp, youtubeUrl: e.target.value})}
                    />
                    <p className="text-[11px] text-slate-400 mt-1">YouTube等の動画URLを入力してください</p>
                  </div>

                  {/* 360°カメラURL */}
                  <div>
                    <label className="block text-xs font-bold text-slate-500 uppercase mb-1">360°カメラURL</label>
                    <input
                      type="text"
                      inputMode="url"
                      placeholder="https://..."
                      className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                      value={newProp.panoramaUrl}
                      onChange={e => setNewProp({...newProp, panoramaUrl: e.target.value})}
                    />
                    <p className="text-[11px] text-slate-400 mt-1">パノラマ・360°画像を閲覧できるURLを入力してください</p>
                  </div>
                </div>
              </div>

              <div className="border-t border-slate-200 pt-4 flex gap-3">
                <button
                  type="submit"
                  className="flex-1 px-4 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm shadow-md"
                >
                  登録する
                </button>
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-4 py-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold text-sm border border-slate-250"
                >
                  キャンセル
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* --- モーダル: 物件の現況更新 (編集) --- */}
      {editingProperty && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden shadow-2xl animate-in fade-in zoom-in-95 duration-200">
            <div className="bg-slate-50 px-6 py-4 border-b border-slate-200 flex justify-between items-center">
              <h3 className="text-lg font-bold text-slate-800">📝 物件現況の更新</h3>
              <button 
                onClick={() => setEditingProperty(null)}
                className="text-slate-400 hover:text-slate-650 text-2xl font-bold"
              >
                &times;
              </button>
            </div>
            
            <form onSubmit={handleEditPropertySubmit} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
              
              <div className="flex justify-between items-center">
                <span className="text-xs font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-mono">
                  ID: {editingProperty.id}
                </span>
                <span className="text-[11px] text-slate-450 font-medium">
                  最終更新: {editingProperty.lastUpdatedBy || '未設定'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="col-span-2">
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">物件名 <span className="text-rose-500">*</span></label>
                  <input
                    type="text"
                    required
                    className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                    value={editingProperty.name}
                    onChange={e => setEditingProperty({...editingProperty, name: e.target.value})}
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">住所（公開用） <span className="text-rose-500">*</span></label>
                  <input
                    type="text"
                    required
                    className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                    value={editingProperty.address}
                    onChange={e => setEditingProperty({...editingProperty, address: e.target.value})}
                  />
                  <p className="text-xs text-slate-500 mt-1">物件一覧など、誰でも見える場所に表示されます。枝番を伏せる場合はここを丁目までにします。</p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-4">
                <div className="col-span-3">
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">
                    枝番込みの住所（住居表示）
                  </label>
                  <input
                    type="text"
                    placeholder="例：東京都渋谷区宇田川町1丁目1-1"
                    className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                    value={editingProperty.fullAddress ?? ''}
                    onChange={e => setEditingProperty({...editingProperty, fullAddress: e.target.value})}
                  />
                  <p className="text-xs text-slate-500 mt-1">
                    内見を<strong>承認した仲介会社にだけ</strong>開示されます（承認メールと予約照会ページ）。
                    公開側には出ません。空欄なら上の公開用住所をそのまま案内します。
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-4">
                <div className="col-span-1">
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">公開設定</label>
                  <select
                    className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                    value={editingProperty.isPublished ? "true" : "false"}
                    onChange={e => setEditingProperty({...editingProperty, isPublished: e.target.value === "true"})}
                  >
                    <option value="true">公開</option>
                    <option value="false">非公開</option>
                  </select>
                </div>
                <div className="col-span-1">
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">販売状況</label>
                  <select
                    className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                    value={editingProperty.salesStatus}
                    onChange={e => { const v = e.target.value; setEditingProperty({ ...editingProperty, salesStatus: v, ...(v === '契約済み' ? { isPublished: false } : {}) }); }}
                  >
                    <option value="販売中">販売中</option>
                    <option value="申込あり">申込あり</option>
                    <option value="契約済み">契約済み</option>
                    <option value="募集停止">募集停止</option>
                    {/* 旧データ互換（移行前の値が入っている場合も選択状態を保持） */}
                    {!['販売中','申込あり','契約済み','募集停止'].includes(editingProperty.salesStatus) && (
                      <option value={editingProperty.salesStatus}>{editingProperty.salesStatus}（旧）</option>
                    )}
                  </select>
                </div>
                <div className="col-span-1">
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">内見状況</label>
                  <select
                    className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                    value={editingProperty.viewingStatus}
                    onChange={e => setEditingProperty({...editingProperty, viewingStatus: e.target.value as any})}
                  >
                    <option value="内見可能">内見可能</option>
                    <option value="リフォーム後の予約受付中">リフォーム後の予約受付中</option>
                    <option value="リフォーム中">リフォーム中</option>
                    <option value="解体中">解体中</option>
                    <option value="内見不可">内見不可</option>
                  </select>
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">内見受付開始日（任意）</label>
                  <input
                    type="date"
                    className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                    value={editingProperty.viewingStartDate ?? ''}
                    onChange={e => setEditingProperty({...editingProperty, viewingStartDate: e.target.value})}
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    設定すると、この日より前の内見予約を受け付けません（仲介画面でも選択不可）。未設定なら日付制限なし。
                  </p>
                </div>
                <label className="col-span-3 flex items-center gap-2 text-sm text-slate-700 font-medium">
                  <input type="checkbox" className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    checked={editingProperty.isAcquisitionPending}
                    onChange={e => setEditingProperty({ ...editingProperty, isAcquisitionPending: e.target.checked })} />
                  仕入決済前（決済前につき公開・販売を停止）
                </label>
              </div>

              <div className="border-t border-slate-200 pt-4 space-y-4">
                <h4 className="text-sm font-bold text-indigo-600 flex items-center gap-1.5">🔑 鍵・キーボックス管理</h4>
                
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">キーボックス設置</label>
                  <select
                    className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                    value={editingProperty.hasKeyBox}
                    onChange={e => setEditingProperty({...editingProperty, hasKeyBox: e.target.value as any})}
                  >
                    <option value="">-- 未選択 --</option>
                    <option value="あり">あり</option>
                    <option value="なし">なし</option>
                  </select>
                </div>

                {editingProperty.hasKeyBox === 'あり' && (
                  <div className="grid grid-cols-2 gap-4 bg-slate-50 p-3 rounded-lg border border-slate-200">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-550 uppercase mb-1">キーボックス管理番号</label>
                      <input
                        type="text"
                        placeholder="例：1、2、3..."
                        className="w-full bg-white border border-slate-250 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-indigo-500"
                        value={editingProperty.keyBoxNumber}
                        onChange={e => setEditingProperty({...editingProperty, keyBoxNumber: e.target.value})}
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-550 uppercase mb-1">解除番号</label>
                      <input
                        type="text"
                        placeholder="4桁の数字など"
                        className="w-full bg-white border border-slate-250 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-indigo-500"
                        value={editingProperty.unlockCode}
                        onChange={e => setEditingProperty({...editingProperty, unlockCode: e.target.value})}
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="block text-[11px] font-bold text-slate-550 uppercase mb-1">設置場所</label>
                      <input
                        type="text"
                        placeholder="例：玄関ドア横パイプスペース内"
                        className="w-full bg-white border border-slate-250 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-indigo-500"
                        value={editingProperty.setupLocation}
                        onChange={e => setEditingProperty({...editingProperty, setupLocation: e.target.value})}
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="border-t border-slate-200 pt-4 grid grid-cols-2 gap-4">
                <div className="col-span-2">
                  <h4 className="text-sm font-bold text-indigo-600 mb-2">📦 現地備品</h4>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">スリッパ設置</label>
                  <select
                    className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                    value={editingProperty.hasSlippers}
                    onChange={e => setEditingProperty({...editingProperty, hasSlippers: e.target.value as any})}
                  >
                    <option value="">-- 未選択 --</option>
                    <option value="あり">あり</option>
                    <option value="なし">なし</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">売り看板設置</label>
                  <select
                    className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                    value={editingProperty.hasSignboard}
                    onChange={e => setEditingProperty({...editingProperty, hasSignboard: e.target.value as any})}
                  >
                    <option value="">-- 未選択 --</option>
                    <option value="あり">あり</option>
                    <option value="なし">なし</option>
                  </select>
                </div>
              </div>

              <div className="border-t border-slate-200 pt-4 space-y-4">
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">備考 (仲介会社に公開)</label>
                  <textarea
                    rows={2}
                    className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                    value={editingProperty.notes}
                    onChange={e => setEditingProperty({...editingProperty, notes: e.target.value})}
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">社内メモ (管理者のみ閲覧可能・完全非公開)</label>
                  <textarea
                    rows={2}
                    placeholder="社内だけで共有したいメモ・注意事項を入力"
                    className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                    value={editingProperty.internalMemo}
                    onChange={e => setEditingProperty({...editingProperty, internalMemo: e.target.value})}
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase mb-1">👤 担当営業メールアドレス (社内のみ・非公開)</label>
                  <input
                    type="text"
                    inputMode="email"
                    placeholder="例：tanaka@tokyomf.co.jp"
                    className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                    value={editingProperty.salesRepEmail}
                    onChange={e => setEditingProperty({...editingProperty, salesRepEmail: e.target.value})}
                  />
                </div>
                <div className="border-t border-slate-200 pt-4 space-y-4">
                  <h4 className="text-sm font-bold text-indigo-600">🔗 公開リンク（仲介会社カードに表示）</h4>

                  {/* 詳細資料URL */}
                  <div>
                    <label className="block text-xs font-bold text-slate-500 uppercase mb-1">詳細資料URL</label>
                    <input
                      type="text"
                      inputMode="url"
                      placeholder="https://..."
                      className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                      value={editingProperty.documentUrl}
                      onChange={e => setEditingProperty({...editingProperty, documentUrl: e.target.value})}
                    />
                    <p className="text-[11px] text-slate-400 mt-1">詳細資料を閲覧できるURLを入力してください</p>
                  </div>

                  {/* ルームツアー動画URL */}
                  <div>
                    <label className="block text-xs font-bold text-slate-500 uppercase mb-1">ルームツアー動画URL</label>
                    <input
                      type="text"
                      inputMode="url"
                      placeholder="https://www.youtube.com/watch?v=..."
                      className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                      value={editingProperty.youtubeUrl}
                      onChange={e => setEditingProperty({...editingProperty, youtubeUrl: e.target.value})}
                    />
                    <p className="text-[11px] text-slate-400 mt-1">YouTube等の動画URLを入力してください</p>
                  </div>

                  {/* 360°カメラURL */}
                  <div>
                    <label className="block text-xs font-bold text-slate-500 uppercase mb-1">360°カメラURL</label>
                    <input
                      type="text"
                      inputMode="url"
                      placeholder="https://..."
                      className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white transition-colors"
                      value={editingProperty.panoramaUrl}
                      onChange={e => setEditingProperty({...editingProperty, panoramaUrl: e.target.value})}
                    />
                    <p className="text-[11px] text-slate-400 mt-1">パノラマ・360°画像を閲覧できるURLを入力してください</p>
                  </div>
                </div>
              </div>

              {/* フッター操作：保存を最優先（全幅・最上段）。売却済み／削除は「管理操作」として
                  下段にまとめ、通常操作（保存・キャンセル）と視覚的に分離して誤操作を防ぐ。 */}
              <div className="border-t border-slate-200 pt-4 space-y-3">
                {/* 主操作：保存 */}
                <button
                  type="submit"
                  className="w-full h-12 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm shadow-md"
                >
                  保存する
                </button>
                {/* 副操作：キャンセル（左）／ 管理操作（右） */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingProperty(null)}
                    className="h-10 px-5 rounded-lg bg-white hover:bg-slate-100 text-slate-600 font-bold text-sm border border-slate-250 whitespace-nowrap"
                  >
                    キャンセル
                  </button>
                  <div className="ml-auto flex items-center gap-2 pl-3 border-l border-slate-200">
                    <span className="text-[11px] font-bold text-slate-400 whitespace-nowrap">管理操作</span>
                    {editingProperty.soldAt ? (
                      <button
                        type="button"
                        onClick={() => handleUnsold(editingProperty.id)}
                        className="h-10 px-4 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-700 font-bold text-sm border border-amber-200 whitespace-nowrap"
                      >
                        売却済みを解除
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => openSold(editingProperty)}
                        className="h-10 px-4 rounded-lg bg-white hover:bg-rose-50 text-rose-600 font-bold text-sm border border-rose-300 whitespace-nowrap"
                      >
                        🏷️ 売却済みにする
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDeleteProperty(editingProperty.id)}
                      title="履歴ごと完全に削除します（通常は売却済みをご利用ください）"
                      className="h-10 px-3 rounded-lg bg-white hover:bg-rose-50 text-rose-500 font-bold text-sm border border-slate-250 whitespace-nowrap"
                    >
                      🗑 削除
                    </button>
                  </div>
                </div>
                <p className="text-[11px] text-slate-400">
                  ※「削除」は物件・内見履歴ごと完全に消去します。売却した物件は「売却済みにする」で保管してください。
                </p>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* --- モーダル: 自動送信メールシミュレーター --- */}
      {/* 操作履歴モーダル（予約／手動予約 共通） */}
      {historyTarget && (
        <OperationHistoryModal
          targetType={historyTarget.type}
          targetId={historyTarget.id}
          title={historyTarget.title}
          onClose={() => setHistoryTarget(null)}
        />
      )}

      {/* 売却済み確認モーダル（キーボックス回収確認つき） */}
      {sellingProperty && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4" onClick={() => !soldBusy && setSellingProperty(null)}>
          <div className="w-full max-w-md rounded-xl bg-white shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="px-5 py-4 border-b border-slate-200 bg-slate-50">
              <h3 className="text-sm font-bold text-slate-800">🏷️ 売却済みにする</h3>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <p className="text-sm font-bold text-slate-800">{sellingProperty.name}</p>
                <p className="text-xs text-slate-500 mt-0.5">📍 {sellingProperty.address}</p>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed bg-slate-50 border border-slate-200 rounded-lg p-3">
                売却済みにすると <b className="text-slate-800">非公開・通常一覧から除外・新規内見予約の停止</b> を一括で行います。
                物件情報と過去の内見履歴は <b className="text-slate-800">削除されず保存</b> されます（誤操作時は解除可能）。
              </p>

              {(() => {
                const items = soldItems(sellingProperty);
                if (items.length === 0) {
                  return (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-500">
                      回収確認が必要な備品（キーボックス・スリッパ・売り看板）の登録はありません。そのまま売却済みにできます。
                    </div>
                  );
                }
                const isOtherKb = soldKbIsOther(sellingProperty);
                const labelOf = (it: string) =>
                  it === 'キーボックス' ? `🔑 キーボックス №${sellingProperty.keyBoxNumber}${isOtherKb ? '（他社）' : ''}` : it === 'スリッパ' ? '🥿 スリッパ' : '🪧 売り看板';
                // キーボックスが他社(金)なら「返却済み/未返却」、それ以外は「回収済み/未回収」
                const doneLabel = (it: string) => (it === 'キーボックス' && isOtherKb ? '返却済み' : '回収済み');
                const pendingLabel = (it: string) => (it === 'キーボックス' && isOtherKb ? '未返却' : '未回収');
                return (
                  <div className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-3 space-y-2.5">
                    <p className="text-sm font-bold text-slate-800">登録備品の回収状況を選択してください</p>
                    {items.map((it) => (
                      <div key={it} className="bg-white rounded-lg border border-slate-200 px-3 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold text-slate-800">{labelOf(it)}</span>
                          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200 shrink-0">
                            <button type="button" onClick={() => setSoldChoices((c) => ({ ...c, [it]: true }))}
                              className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors ${soldChoices[it] === true ? 'bg-emerald-600 text-white shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
                              {doneLabel(it)}
                            </button>
                            <button type="button" onClick={() => setSoldChoices((c) => ({ ...c, [it]: false }))}
                              className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors ${soldChoices[it] === false ? 'bg-amber-500 text-white shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
                              {pendingLabel(it)}
                            </button>
                          </div>
                        </div>
                        {/* 自社キーボックスを回収済みにした場合のみ、直下に社内保管場所（4F初期／その他は自由入力）。他社は不要 */}
                        {it === 'キーボックス' && !isOtherKb && soldChoices[it] === true && (
                          <div className="mt-2 pt-2 border-t border-slate-100">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-[11px] font-bold text-slate-500">社内保管場所</span>
                              <div className="flex items-center gap-0.5 bg-slate-100 p-1 rounded-lg border border-slate-200">
                                <button type="button" onClick={() => setSoldKbLoc('4F')}
                                  className={`px-2.5 py-0.5 rounded-md text-[11px] font-bold transition-colors ${soldKbLoc === '4F' ? 'bg-sky-600 text-white shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
                                  4F
                                </button>
                                <button type="button" onClick={() => setSoldKbLoc('その他')}
                                  className={`px-2.5 py-0.5 rounded-md text-[11px] font-bold transition-colors ${soldKbLoc === 'その他' ? 'bg-slate-700 text-white shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
                                  その他
                                </button>
                              </div>
                              {soldKbLoc === 'その他' && (
                                <input
                                  type="text" autoFocus placeholder="保管場所を入力（例：2F書庫）"
                                  className="flex-1 min-w-[140px] bg-slate-50 border border-slate-250 rounded-lg px-2.5 py-1 text-xs text-slate-900 focus:outline-none focus:border-indigo-500 focus:bg-white"
                                  value={soldKbLocText} onChange={(e) => setSoldKbLocText(e.target.value)}
                                />
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                    <p className="text-[11px] text-slate-500">
                      回収済み/返却済みは日時・担当者を記録（自社キーボックスは指定の保管場所で社内在庫へ／他社=金は返却記録のみで在庫に戻しません）。未回収/未返却は回収・返却待ちに残ります。
                    </p>
                  </div>
                );
              })()}
            </div>
            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button onClick={() => !soldBusy && setSellingProperty(null)} className="px-4 py-2 rounded-lg bg-white hover:bg-slate-100 text-slate-600 border border-slate-250 text-xs font-bold">
                キャンセル
              </button>
              <button
                onClick={confirmSold}
                disabled={
                  soldBusy
                  || soldItems(sellingProperty).some((it) => typeof soldChoices[it] !== 'boolean')
                  || (soldChoices['キーボックス'] === true && !soldKbIsOther(sellingProperty) && soldKbLoc === 'その他' && !soldKbLocText.trim())
                }
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-md disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {soldBusy ? '処理中...' : '売却済みにする'}
              </button>
            </div>
          </div>
        </div>
      )}

      {selectedReservationForMail && (() => {
        const prop = getPropertyForReservation(selectedReservationForMail.propertyId);
        return (
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl animate-in fade-in zoom-in-95 duration-200">
              <div className="bg-slate-50 px-6 py-4 border-b border-slate-200 flex justify-between items-center shrink-0">
                <h3 className="text-lg font-bold text-emerald-600 flex items-center gap-2">
                  <span>✉️</span> 自動メール送信シミュレーター
                </h3>
                <button 
                  onClick={() => setSelectedReservationForMail(null)}
                  className="text-slate-400 hover:text-slate-650 text-2xl font-bold"
                >
                  &times;
                </button>
              </div>
              
              <div className="p-6 space-y-4 overflow-y-auto flex-1">
                <p className="text-xs text-slate-500 font-medium">
                  ※ 内見承認が完了しました。システムより仲介業者様宛に以下のメールが自動送信されています。
                </p>

                <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 font-mono text-xs text-slate-700 space-y-3 shadow-inner">
                  <div>
                    <span className="text-slate-500">件名:</span> <span className="text-slate-900 font-bold">【内見確定】内見のご案内と鍵情報のお知らせ（東京みらい不動産）</span>
                  </div>
                  <div>
                    <span className="text-slate-500">宛先:</span> <span className="text-indigo-600 font-bold">{selectedReservationForMail.email}</span> ({selectedReservationForMail.companyName} {selectedReservationForMail.agentName}様)
                  </div>

                  {/* ① メール最上部に表示される変更・キャンセルの案内 */}
                  <div className="border-2 border-rose-500 bg-rose-50 rounded-lg p-3.5 space-y-1.5">
                    <div className="font-bold text-rose-700 text-[13px]">【{CANCEL_NOTICE_TITLE}】</div>
                    <div className="text-rose-800 leading-relaxed font-sans">
                      ご予約時間の変更またはキャンセルをご希望の場合は、<strong>システムからの変更はできません。</strong>
                      お手数ですが、<strong>{COMPANY_NAME}（TEL：{COMPANY_PHONE}）</strong>までお電話にてご連絡ください。
                    </div>
                  </div>

                  <div className="border-t border-slate-200 pt-3 text-slate-800 whitespace-pre-wrap leading-relaxed">
{`${selectedReservationForMail.companyName}
${selectedReservationForMail.agentName} 様

いつも大変お世話になっております。
東京みらい不動産でございます。

お申込みいただきました下記物件の内見希望につきまして、以下の通りご案内を確定いたしました。

■ 内見概要
【物件名】 ${selectedReservationForMail.propertyName}
【日時】 ${selectedReservationForMail.preferredDate} ${timeLabel(selectedReservationForMail)}
【予約詳細照会URL】 ${window.location.origin}/broker/reservation/${selectedReservationForMail.id}

■ 担当者連絡先
会社：${COMPANY_PHONE}
担当：（担当者マスタに登録された携帯番号）

■ 鍵の受け渡しについて
${prop?.hasKeyBox === 'あり' ? `本物件はキーボックスでの鍵受け渡しとなります。
キーボックスの暗証番号・設置場所は、下記の予約詳細ページにてご確認ください。

　${window.location.origin}/broker/reservation/${selectedReservationForMail.id}

━━━━━━━━━━━━━━━━━━━━━━━━━━━
　鍵情報は【内見日の前日から当日まで】のみ表示されます。
━━━━━━━━━━━━━━━━━━━━━━━━━━━
※ 内見日の前日になりましたら、上記ページを開いてご確認ください。` : '本物件はキーボックスを使用しない鍵受け渡しとなります。担当者より別途ご案内いたします。'}

■ 注意事項
・内見終了後は、必ずキーボックスに鍵を戻し、ダイヤルをランダムに回して施錠を確認してください。
・電気・エアコンをご利用になった場合は、退室時に必ず消灯・停止してください。
・現地備品（スリッパ・売り看板など）は持ち出さないようお願いいたします。

よろしくお願い申し上げます。

--------------------------------------------------
株式会社東京みらい不動産

〒160-0022
東京都新宿区新宿1丁目17-6
TEL：03-6457-8925
FAX：03-6457-8975
HP：https://www.tokyorf.com/
--------------------------------------------------`}
                  </div>

                  {/* ⑦ 担当者マスタに名刺が登録されていれば添付される */}
                  <div className="border-t border-slate-200 pt-3 text-[11px] text-slate-500 font-sans">
                    📎 添付：物件の担当営業に名刺が登録されている場合、承認メールへ自動添付されます（担当者マスタで設定）。
                  </div>
                </div>
              </div>

              {/* フッター（常に表示・スクロールしても隠れない） */}
              <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 text-right shrink-0">
                <button
                  onClick={() => setSelectedReservationForMail(null)}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs tracking-wide shadow-sm"
                >
                  閉じる
                </button>
              </div>
            </div>
          </div>
        );
      })()}

    </div>
  );
}
