import { FormEvent, ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { NavLink, Route, Routes, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft, ArrowUpRight, AudioLines, Bell, Check, CheckCircle2, ChevronDown, CircleDollarSign,
  ClipboardList, Mic, MoreHorizontal, Phone, Plus, Search, Users, X
} from "lucide-react";
import { formatCurrency, formatDate, formatDateWithWeekday } from "./format";

type Confidence = "certain" | "check" | "missing";
type FieldValue = { value: string | number | null; confidence: Confidence; span?: string; unit?: string };
type Fields = Record<string, FieldValue>;
type Customer = { id: string; name: string; company?: string | null; phone?: string | null; email?: string | null; notes?: string | null };
type Deal = { id: string; customer_id: string; product?: string | null; quantity?: number | null; value_paise?: number | null; stage: string; expected_delivery?: string | null };
type Followup = { id: string; customer_id: string; title: string; due_date: string; priority: string; status: string; overdue: boolean; customerName?: string };
type Candidate = { id: string; name: string; company?: string | null; score: number };
type Preview = { transcript: string; fields: Fields; candidates: Candidate[]; customerId?: string | null };
type HomeData = {
  statistics: { openDeals: number | null; pipelineValuePaise: number | null; overdue: number };
  widgets: {
    customers: { available: boolean; data: Customer[] };
    deals: { available: boolean; data: { openCount: number; pipelineValuePaise: number } | null };
    followups: { available: boolean; data: Followup[] };
  };
};
type Interaction = { id: string; customer_id?: string; transcript: string; summary: string; created_at: string; type: string };
type ManifestResponse = { modules: Record<string, { unit: string }> };
type SpeechResultLike = ArrayLike<{ transcript: string }> & { isFinal: boolean };
type SpeechEventLike = { results: ArrayLike<SpeechResultLike> };
type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  onresult: ((event: SpeechEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};
type SpeechWindow = Window & {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
};

const stages = ["New Lead", "Contacted", "Negotiation", "Proposal Sent", "Won", "Lost"];
const exampleText = "Met Rakesh from ABC Industries, they need 500 units, follow up next Monday.";

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...init,
    headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers }
  });
  const payload = await response.json().catch(() => ({})) as { error?: { message?: string } } & T;
  if (!response.ok) throw new Error(payload.error?.message || "Something went wrong. Please try again.");
  return payload;
}

function todayString() { return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()); }
function initials(name: string) { return name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase(); }

function ErrorState({ error, retry }: { error: string; retry: () => void }) {
  return <div className="error-state" role="alert"><span>{error}</span><button className="button button-subtle" onClick={retry}>Retry</button></div>;
}

function App() {
  const [modules, setModules] = useState<Record<string, boolean>>({});
  const [toast, setToast] = useState("");
  const [globalError, setGlobalError] = useState("");
  useEffect(() => {
    let active = true;
    const loadModules = async () => {
      try {
        const result = await api<ManifestResponse>("/modules");
        if (!active) return;
        const available = {
          customers: Boolean(result.modules.customer),
          deals: Boolean(result.modules.deal),
          followups: Boolean(result.modules.followup)
        };
        setModules(available);
        setGlobalError("");
      } catch (error) {
        if (active) setGlobalError(error instanceof Error ? error.message : "Some features are unavailable.");
      }
    };
    void loadModules();
    const retry = window.setInterval(() => void loadModules(), 15000);
    return () => { active = false; window.clearInterval(retry); };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <NavLink to="/" className="brand"><span className="brand-mark"><AudioLines size={21} /></span><span>yamal</span></NavLink>
        <div className="rail-label">WORKSPACE</div>
        <nav className="main-nav" aria-label="Main navigation">
          <NavLink end to="/" className={({ isActive }) => `nav-link ${isActive ? "active" : ""}`}><AudioLines size={19} /><span>Home</span></NavLink>
          {modules.customers && <NavLink to="/customers" className={({ isActive }) => `nav-link ${isActive ? "active" : ""}`}><Users size={19} /><span>Customers</span></NavLink>}
          {modules.deals && <NavLink to="/deals" className={({ isActive }) => `nav-link ${isActive ? "active" : ""}`}><CircleDollarSign size={19} /><span>Deals</span></NavLink>}
          {modules.followups && <NavLink to="/followups" className={({ isActive }) => `nav-link ${isActive ? "active" : ""}`}><ClipboardList size={19} /><span>Follow-ups</span></NavLink>}
        </nav>
        <div className="sidebar-bottom"><div className="avatar">P</div><div><strong>My workspace</strong><small>Single-user demo</small></div><MoreHorizontal size={19} /></div>
      </aside>
      <main className="main-content">
        <header className="mobile-header">
          <NavLink to="/" className="brand"><span className="brand-mark"><AudioLines size={21} /></span><span>yamal</span></NavLink>
          <span className="today-label">{new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short" }).format(new Date())}</span>
        </header>
        {globalError && <div className="global-error">{globalError}</div>}
        <Routes>
          <Route path="/" element={<HomePage notify={setToast} />} />
          <Route path="/customers" element={<CustomersPage notify={setToast} />} />
          <Route path="/customers/:id" element={<CustomerDetail />} />
          <Route path="/deals" element={<DealsPage />} />
          <Route path="/followups" element={<FollowupsPage notify={setToast} />} />
          <Route path="*" element={<HomePage notify={setToast} />} />
        </Routes>
      </main>
      <nav className="mobile-nav" aria-label="Mobile navigation">
        <NavLink end to="/"><AudioLines size={19} /><span>Home</span></NavLink>
        {modules.customers && <NavLink to="/customers"><Users size={19} /><span>Customers</span></NavLink>}
        {modules.deals && <NavLink to="/deals"><CircleDollarSign size={19} /><span>Deals</span></NavLink>}
        {modules.followups && <NavLink to="/followups"><ClipboardList size={19} /><span>Follow-ups</span></NavLink>}
      </nav>
      {toast && <div className="toast" role="status"><CheckCircle2 size={18} />{toast}</div>}
    </div>
  );
}

function HomePage({ notify }: { notify: (message: string) => void }) {
  const [home, setHome] = useState<HomeData | null>(null);
  const [loadError, setLoadError] = useState("");
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [recognitionSupported, setRecognitionSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [recognition, setRecognition] = useState<SpeechRecognitionLike | null>(null);
  const navigate = useNavigate();

  const loadHome = useCallback(async () => {
    setLoadError("");
    try { setHome(await api<HomeData>("/home")); }
    catch (err) { setLoadError(err instanceof Error ? err.message : "Could not load Home."); }
  }, []);
  useEffect(() => { void loadHome(); }, [loadHome]);
  useEffect(() => {
    const speechWindow = window as SpeechWindow;
    setRecognitionSupported(Boolean(speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition));
  }, []);

  function toggleListening() {
    if (recognition) {
      recognition.stop();
      setRecognition(null);
      setListening(false);
      return;
    }
    const speechWindow = window as SpeechWindow;
    const Constructor = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
    if (!Constructor) return;
    const instance = new Constructor();
    instance.lang = "en-IN";
    instance.interimResults = false;
    instance.onresult = (event) => {
      const transcript = Array.from(event.results).map((result) => result[0]?.transcript || "").join(" ").trim();
      if (transcript) setText((current) => `${current}${current.trim() ? " " : ""}${transcript}`);
    };
    instance.onerror = () => setError("Voice capture was interrupted. You can type or use system dictation instead.");
    instance.onend = () => { setListening(false); setRecognition(null); };
    try { instance.start(); setRecognition(instance); setListening(true); setError(""); }
    catch { setError("Voice capture could not start. You can type or use system dictation instead."); }
  }

  async function processText() {
    if (!text.trim()) { setError("Tell Yamal what happened first."); return; }
    setWorking(true); setError("");
    try {
      setPreview(await api<Preview>("/interactions/preview", { method: "POST", body: JSON.stringify({ text: text.trim() }) }));
    } catch (err) { setError(err instanceof Error ? err.message : "Could not process that note."); }
    finally { setWorking(false); }
  }
  async function completeFollowup(id: string) {
    try {
      await api(`/followups/${id}/complete`, { method: "PATCH", body: JSON.stringify({}) });
      notify("Follow-up marked done");
      await loadHome();
    } catch (err) { setError(err instanceof Error ? err.message : "Could not complete follow-up."); }
  }

  return (
    <div className="page home-page">
      <div className="page-heading home-heading">
        <div><p className="eyebrow">{new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long" }).format(new Date())}</p><h1>Good morning</h1><p className="muted">A clear head makes a great day in the field.</p></div>
        <button className="icon-button notification-button" aria-label="Notifications"><Bell size={18} /></button>
      </div>
      <section className="capture-card">
        <div className="capture-title"><span className="capture-icon"><AudioLines size={20} /></span><div><h2>Capture a conversation</h2><p>Speak naturally. We’ll take care of the details.</p></div></div>
        <textarea value={text} onChange={(event) => setText(event.target.value)} placeholder="Tell Yamal what happened…" maxLength={5000} aria-label="Conversation notes" />
        <div className="capture-footer">
          <div className="capture-hint">
            {recognitionSupported
              ? <button className={`icon-button mic-button ${listening ? "listening" : ""}`} onClick={toggleListening} aria-label={listening ? "Stop voice capture" : "Start voice capture"}><Mic size={18} /></button>
              : <span className="dictation-hint"><Mic size={15} /> Type, use system dictation, or Wispr Flow</span>}
          </div>
          <button className="button button-primary" onClick={processText} disabled={working}>{working ? "Processing…" : <>Process <ArrowUpRight size={16} /></>}</button>
        </div>
        {error && <p className="inline-error" role="alert">{error}</p>}
        <div className="examples"><span>TRY AN EXAMPLE</span><button onClick={() => setText(exampleText)}>Rakesh · ABC Industries</button><button onClick={() => setText("Called Priya from Metro Wholesale about 2 lakh worth of pumps, deliver by 15th, call tomorrow.")}>Priya · Metro Wholesale</button><button onClick={() => setText("Rahul ko 300 pieces chahiye, kal follow up karna.")}>Hinglish note</button></div>
      </section>
      <section className="stat-grid" aria-label="Business summary">
        <StatCard label="Open deals" value={home?.statistics.openDeals === null || home?.statistics.openDeals === undefined ? "Unavailable" : String(home.statistics.openDeals)} icon={<CircleDollarSign size={17} />} unavailable={!home?.widgets.deals.available} />
        <StatCard label="Pipeline value" value={home?.statistics.pipelineValuePaise === null || home?.statistics.pipelineValuePaise === undefined ? "Unavailable" : formatCurrency(home.statistics.pipelineValuePaise)} icon={<ArrowUpRight size={17} />} unavailable={!home?.widgets.deals.available} />
        <StatCard label="Overdue" value={home?.statistics.overdue === undefined ? "—" : String(home.statistics.overdue)} icon={<Bell size={17} />} accent={(home?.statistics.overdue || 0) > 0} unavailable={!home?.widgets.followups.available} />
      </section>
      <section className="today-section">
        <div className="section-heading"><div><h2>Today</h2><p className="muted">Your next small wins</p></div><NavLink to="/followups" className="text-link">View all <ArrowUpRight size={15} /></NavLink></div>
        {loadError ? <ErrorState error={loadError} retry={() => void loadHome()} /> : !home?.widgets.followups.available ? <div className="unavailable-card">Follow-ups are unavailable right now.</div> :
          home.widgets.followups.data.length === 0 ? <div className="empty-card"><CheckCircle2 size={21} /><div><strong>All caught up</strong><p>No follow-ups due today.</p></div></div> :
          <div className="today-list">{home.widgets.followups.data.map((task) => <div className={`today-row ${task.overdue ? "is-overdue" : ""}`} key={task.id}>
            <button className="check-button" aria-label={`Complete ${task.title}`} onClick={() => void completeFollowup(task.id)}><Check size={14} /></button>
            <div className="today-task"><strong>{task.title}</strong><span>{task.customerName} · {task.due_date < todayString() ? "Overdue" : "Due today"}</span></div>
            {task.overdue && <span className="badge badge-red">Overdue</span>}
          </div>)}</div>}
      </section>
      {preview && <ReviewModal draft={preview} close={() => setPreview(null)} saved={async () => {
        setPreview(null); setText(""); notify("Interaction saved"); await loadHome(); navigate("/");
      }} />}
    </div>
  );
}

function StatCard({ label, value, icon, unavailable, accent }: { label: string; value: string; icon: ReactNode; unavailable?: boolean; accent?: boolean }) {
  return <div className={`stat-card ${accent ? "stat-alert" : ""}`}><span className="stat-icon">{icon}</span><span className="stat-label">{label}</span><strong className={unavailable ? "stat-unavailable" : ""}>{value}</strong></div>;
}

function ReviewModal({ draft, close, saved }: { draft: Preview; close: () => void; saved: () => Promise<void> }) {
  const [fields, setFields] = useState<Fields>(draft.fields);
  const [customerId, setCustomerId] = useState<string | null>(draft.customerId || null);
  const [acknowledged, setAcknowledged] = useState<Set<string>>(new Set());
  const [moreDetails, setMoreDetails] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const unresolved = Object.entries(fields).filter(([name, item]) => item.confidence === "check" && !acknowledged.has(name));
  const name = fields.customerName?.value;

  function setValue(key: string, value: string | number) {
    const nextValue = value === "" ? null : value;
    setFields((current) => ({ ...current, [key]: { ...current[key], value: nextValue, confidence: nextValue !== null ? "certain" : "missing" } }));
    setAcknowledged((current) => { const next = new Set(current); next.delete(key); return next; });
  }
  function fieldText(key: string) { return fields[key]?.value === null || fields[key]?.value === undefined ? "" : String(fields[key].value); }
  function toggleAcknowledged(key: string) {
    setAcknowledged((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  }
  async function save() {
    setSaving(true); setError("");
    try {
      const key = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
      await api("/interactions/confirm", {
        method: "POST",
        headers: { "Idempotency-Key": key },
        body: JSON.stringify({ transcript: draft.transcript, fields, customerId, acknowledgedFields: [...acknowledged] })
      });
      await saved();
    } catch (err) { setError(err instanceof Error ? err.message : "Could not save this interaction."); }
    finally { setSaving(false); }
  }
  function reviewField(label: string, key: string, placeholder: string, kind: "text" | "number" | "date" = "text") {
    const current = fields[key] || { value: null, confidence: "missing" as Confidence };
    const flagged = current.confidence === "check";
    return <div className={`review-row ${flagged ? "review-uncertain" : ""}`} key={key}>
      <label htmlFor={`review-${key}`}>{label}</label>
      <div className="review-input-wrap">
        <input id={`review-${key}`} type={kind} value={fieldText(key)} placeholder={placeholder} onChange={(event) => setValue(key, kind === "number" && event.target.value ? Number(event.target.value) : event.target.value)} />
        {flagged && <button className={`resolve-button ${acknowledged.has(key) ? "resolved" : ""}`} onClick={() => toggleAcknowledged(key)}>{acknowledged.has(key) ? "Confirmed" : "Use this"}</button>}
        {!fieldText(key) && current.confidence === "missing" && <span className="missing-label">Missing</span>}
      </div>
      {flagged && !acknowledged.has(key) && <small className="uncertainty-note">{/\b\d{1,2}(?:st|nd|rd|th)\b/i.test(current.span || "") ? "Which month?" : "Please check this field before saving."}</small>}
      {kind === "date" && fieldText(key) && <small className="date-display">{formatDateWithWeekday(fieldText(key))}</small>}
    </div>;
  }

  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <section className="review-modal" role="dialog" aria-modal="true" aria-labelledby="review-title">
      <div className="modal-header"><div><p className="eyebrow">REVIEW BEFORE SAVING</p><h2 id="review-title">Does this look right?</h2></div><button className="icon-button" aria-label="Close review" onClick={close}><X size={19} /></button></div>
      <div className="transcript-preview"><AudioLines size={16} /><span>“{draft.transcript}”</span></div>
      <div className="review-fields">
        <div className="review-row customer-review">
          <label htmlFor="review-customer">Customer</label>
          <div className="review-input-wrap">
            <input id="review-customer" value={fieldText("customerName")} placeholder="Customer name" onChange={(event) => { setValue("customerName", event.target.value); setCustomerId(null); }} />
            <input value={fieldText("company")} placeholder="Company" onChange={(event) => { setValue("company", event.target.value); setCustomerId(null); }} />
          </div>
          {draft.candidates.length > 0 && <div className="customer-match-options">
            <span className="field-caption">Link to an existing customer or create new</span>
            <div className="match-options">
              {draft.candidates.map((candidate) => <button key={candidate.id} className={`match-option ${customerId === candidate.id ? "selected" : ""}`} onClick={() => { setCustomerId(candidate.id); setValue("customerName", candidate.name); setValue("company", candidate.company || ""); }}><span>{candidate.name} · {candidate.company}</span>{customerId === candidate.id && <Check size={15} />}</button>)}
              <button className={`match-option ${!customerId ? "selected" : ""}`} onClick={() => setCustomerId(null)}><span>Create a new customer</span>{!customerId && <Plus size={15} />}</button>
            </div>
          </div>}
        </div>
        <div className="review-two-col">
          <div className="review-group"><h3>Order</h3>{reviewField("Quantity", "quantity", "e.g. 500", "number")}{reviewField("Product", "product", "Product or service")}</div>
          <div className="review-group"><h3>Value</h3>
            <div className={`review-row ${fields.dealValue?.confidence === "check" ? "review-uncertain" : ""}`}>
              <label htmlFor="review-value">Deal value</label><div className="review-input-wrap"><input id="review-value" type="number" min="0" step="0.01" value={fields.dealValue?.value == null ? "" : Number(fields.dealValue.value) / 100} placeholder="Missing" onChange={(event) => setValue("dealValue", event.target.value ? Math.round(Number(event.target.value) * 100) : "")} />{fields.dealValue?.value == null && <span className="missing-label">Missing</span>}</div>
              <small className="field-caption">Enter amount in ₹</small>
            </div>
          </div>
        </div>
        <div className="review-two-col">
          <div className="review-group"><h3>Deliver by</h3>{reviewField("Delivery date", "deliveryDate", "Choose a date", "date")}</div>
          <div className="review-group"><h3>Follow up</h3>{reviewField("Date", "followUpDate", "Choose a date", "date")}{reviewField("Action", "followUpAction", "Call, visit, or remind")}</div>
        </div>
        <button className="details-toggle" onClick={() => setMoreDetails((value) => !value)}>{moreDetails ? "Less details" : "More details"}<ChevronDown size={16} className={moreDetails ? "rotate" : ""} /></button>
        {moreDetails && <div className="more-details">
          {reviewField("Phone", "phone", "Phone number")}
          <div className="review-row"><label htmlFor="review-stage">Deal stage</label><select id="review-stage" value={fieldText("dealStage")} onChange={(event) => setValue("dealStage", event.target.value)}><option value="">Not specified</option>{stages.map((stage) => <option key={stage}>{stage}</option>)}</select></div>
          <div className="review-row"><label htmlFor="review-type">Interaction type</label><select id="review-type" value={fieldText("interactionType") || "note"} onChange={(event) => setValue("interactionType", event.target.value)}>{["note", "call", "meeting", "visit", "email", "whatsapp"].map((item) => <option key={item}>{item}</option>)}</select></div>
          {reviewField("Summary", "summary", "Short note")}
        </div>}
      </div>
      {error && <div className="inline-error" role="alert">{error}</div>}
      <div className="modal-footer"><span className="save-hint">{unresolved.length > 0 ? `${unresolved.length} field${unresolved.length > 1 ? "s" : ""} need checking` : !customerId && !fieldText("company") && !fieldText("phone") ? "Add a company or phone to create this customer." : "Nothing is saved until you confirm."}</span><button className="button button-subtle" onClick={close}>Cancel</button><button className="button button-primary" onClick={() => void save()} disabled={saving || unresolved.length > 0 || !String(name || "").trim() || (!customerId && !fieldText("company") && !fieldText("phone"))}>{saving ? "Saving…" : <>Save <Check size={16} /></>}</button></div>
    </section>
  </div>;
}

function CustomersPage({ notify }: { notify: (message: string) => void }) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [lastContacted, setLastContacted] = useState<Map<string, string>>(new Map());
  const [historyUnavailable, setHistoryUnavailable] = useState(false);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [formError, setFormError] = useState("");
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();
  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const response = await api<{ customers: Customer[] }>(`/customers${query ? `?q=${encodeURIComponent(query)}` : ""}`);
      setCustomers(response.customers);
      setHistoryUnavailable(false);
      try {
        const history = await api<{ interactions: Interaction[] }>("/interactions");
        const contacts = new Map<string, string>();
        for (const interaction of history.interactions) {
          if (interaction.customer_id && !contacts.has(interaction.customer_id)) contacts.set(interaction.customer_id, interaction.created_at);
        }
        setLastContacted(contacts);
      } catch {
        setHistoryUnavailable(true);
        setLastContacted(new Map());
      }
    } catch (err) { setError(err instanceof Error ? err.message : "Could not load customers."); }
    finally { setLoading(false); }
  }, [query]);
  useEffect(() => { void load(); }, [load]);
  async function addCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (!String(form.get("company") || "").trim() && !String(form.get("phone") || "").trim()) {
      setFormError("Add a company or phone number in More details.");
      return;
    }
    try {
      await api("/customers", { method: "POST", body: JSON.stringify({ name: form.get("name"), company: form.get("company"), phone: form.get("phone"), email: form.get("email"), notes: form.get("notes") }) });
      setShowAdd(false); notify("Customer added"); await load();
    } catch (err) { setFormError(err instanceof Error ? err.message : "Could not add customer."); }
  }
  return <div className="page">
    <PageHeader eyebrow="YOUR RELATIONSHIPS" title="Customers" description="Keep the people behind every conversation close." action={<button className="button button-primary" onClick={() => { setFormError(""); setShowAdd(true); }}><Plus size={16} /> Add customer</button>} />
    <div className="search-box"><Search size={18} /><input placeholder="Search name, company, or phone" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search customers" /></div>
    {error && <ErrorState error={error} retry={() => void load()} />}
    {historyUnavailable && <p className="muted">Last-contact details are temporarily unavailable.</p>}
    {loading ? <SkeletonRows /> : customers.length === 0 ? <EmptyState title="No customers found" text={query ? "Try another name, company, or phone." : "Add a customer or capture a conversation to get started."} /> :
      <div className="data-card customer-list">{customers.map((customer) => <button className="customer-list-row" key={customer.id} onClick={() => navigate(`/customers/${customer.id}`)}>
        <span className="customer-avatar">{initials(customer.name)}</span><span className="customer-main"><strong>{customer.name}</strong><small>{customer.company || "Independent customer"}</small></span><span className="customer-contact">{lastContacted.has(customer.id) ? `Last contacted ${formatDate(lastContacted.get(customer.id))}` : "No interactions yet"}</span><ArrowUpRight size={17} className="row-arrow" />
      </button>)}</div>}
    {showAdd && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowAdd(false); }}><section className="small-modal" role="dialog" aria-modal="true">
      <div className="modal-header"><div><p className="eyebrow">NEW RELATIONSHIP</p><h2>Add customer</h2></div><button className="icon-button" onClick={() => setShowAdd(false)} aria-label="Close"><X size={18} /></button></div>
      <form className="form-stack" onSubmit={(event) => void addCustomer(event)}><label>Name<input name="name" required maxLength={120} /></label><label>Company<input name="company" maxLength={200} /></label><button className="details-toggle" type="button" onClick={(event) => event.currentTarget.nextElementSibling?.classList.toggle("hidden")}>More details <ChevronDown size={16} /></button><div className="optional-fields hidden"><label>Phone<input name="phone" maxLength={30} /></label><label>Email<input name="email" type="email" maxLength={200} /></label><label>Notes<textarea name="notes" maxLength={1000} /></label></div>{formError && <p className="inline-error" role="alert">{formError}</p>}<button className="button button-primary" type="submit">Add customer <Check size={16} /></button></form>
    </section></div>}
  </div>;
}

function CustomerDetail() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [interactions, setInteractions] = useState<Interaction[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [followups, setFollowups] = useState<Followup[]>([]);
  const [tab, setTab] = useState<"Activity" | "Deals" | "Follow-ups">("Activity");
  const [error, setError] = useState("");
  const [unavailable, setUnavailable] = useState<Record<string, boolean>>({});
  useEffect(() => {
    api<{ customer: Customer }>(`/customers/${id}`).then((result) => setCustomer(result.customer))
      .catch((err: Error) => setError(err.message));
    api<{ interactions: Interaction[] }>(`/interactions?customerId=${encodeURIComponent(id)}`).then((result) => setInteractions(result.interactions))
      .catch(() => setUnavailable((current) => ({ ...current, Activity: true })));
    api<{ deals: Deal[] }>(`/deals?customerId=${encodeURIComponent(id)}`).then((result) => setDeals(result.deals))
      .catch(() => setUnavailable((current) => ({ ...current, Deals: true })));
    api<{ followups: Followup[] }>(`/followups?customerId=${encodeURIComponent(id)}`).then((result) => setFollowups(result.followups))
      .catch(() => setUnavailable((current) => ({ ...current, "Follow-ups": true })));
  }, [id]);
  return <div className="page">
    <button className="back-link" onClick={() => navigate("/customers")}><ArrowLeft size={16} /> Customers</button>
    {error ? <ErrorState error={error} retry={() => window.location.reload()} /> : !customer ? <SkeletonRows /> : <>
      <PageHeader eyebrow="CUSTOMER" title={customer.name} description={customer.company || "Independent customer"} />
      <div className="profile-card"><span className="profile-avatar">{initials(customer.name)}</span><div><strong>{customer.name}</strong><p>{customer.company || "Independent customer"}</p></div><div className="profile-contact">{customer.phone && <span><Phone size={15} />{customer.phone}</span>}{customer.email && <span>{customer.email}</span>}</div></div>
      <section className="today-section">
        <div className="segmented-control customer-tabs" role="tablist">{(["Activity", "Deals", "Follow-ups"] as const).map((item) => <button role="tab" aria-selected={tab === item} className={tab === item ? "selected" : ""} key={item} onClick={() => setTab(item)}>{item}</button>)}</div>
        {unavailable[tab] ? <div className="unavailable-card">{tab === "Activity" ? "Activity is" : `${tab} are`} temporarily unavailable.</div> :
          tab === "Activity" ? interactions.length ? <div className="data-card activity-list">{interactions.map((interaction) => <article key={interaction.id}><span className="activity-icon"><AudioLines size={16} /></span><div><strong>{interaction.summary || interaction.transcript}</strong><p>{interaction.transcript}</p><small>{new Date(interaction.created_at).toLocaleString("en-IN")}</small></div></article>)}</div> : <EmptyState title="No activity yet" text="Capture a conversation to start building this relationship." /> :
          tab === "Deals" ? deals.length ? <div className="data-card customer-linked-list">{deals.map((deal) => <div key={deal.id}><span><strong>{deal.product || "New opportunity"}</strong><small>{deal.stage} · {deal.quantity ?? "Quantity not set"}</small></span><b>{formatCurrency(deal.value_paise)}</b></div>)}</div> : <EmptyState title="No deals yet" text="Capture a conversation to create an opportunity." /> :
          followups.length ? <div className="data-card customer-linked-list">{followups.map((followup) => <div key={followup.id}><span><strong>{followup.title}</strong><small>{followup.status} · Due {formatDate(followup.due_date)}</small></span>{followup.overdue && <span className="badge badge-red">Overdue</span>}</div>)}</div> : <EmptyState title="No follow-ups yet" text="Log an interaction to create a follow-up." />}
      </section>
    </>}
  </div>;
}

function DealsPage() {
  const [deals, setDeals] = useState<Deal[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customersUnavailable, setCustomersUnavailable] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);
  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const [dealResult, customerResult] = await Promise.all([
        api<{ deals: Deal[] }>("/deals"),
        api<{ customers: Customer[] }>("/customers").catch(() => null)
      ]);
      setDeals(dealResult.deals);
      setCustomers(customerResult?.customers || []);
      setCustomersUnavailable(!customerResult);
    } catch (err) { setError(err instanceof Error ? err.message : "Could not load deals."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const customerMap = useMemo(() => new Map(customers.map((customer) => [customer.id, customer.name])), [customers]);
  async function updateStage(id: string, stage: string) {
    try { await api(`/deals/${id}/stage`, { method: "PATCH", body: JSON.stringify({ stage }) }); await load(); }
    catch (err) { setError(err instanceof Error ? err.message : "Could not update stage."); }
  }
  return <div className="page">
    <PageHeader eyebrow="SALES PIPELINE" title="Deals" description="Every opportunity, moving at its own pace." />
    {error && <ErrorState error={error} retry={() => void load()} />}
    {customersUnavailable && <p className="muted">Customer names are temporarily unavailable; deals are still shown.</p>}
    {loading ? <SkeletonRows /> : deals.length === 0 ? <EmptyState title="No deals yet" text="Capture a customer conversation to create your first deal." /> :
      <div className="stage-board">{stages.map((stage) => {
        const group = deals.filter((deal) => deal.stage === stage);
        if (!group.length) return null;
        return <section className="stage-column" key={stage}><div className="stage-heading"><h2>{stage}</h2><span>{group.length}</span></div>{group.map((deal) => <article className="deal-card" key={deal.id}>
          <button className="deal-card-main" onClick={() => setExpanded(expanded === deal.id ? null : deal.id)}><span className="deal-customer-avatar">{initials(customerMap.get(deal.customer_id) || "?")}</span><span><strong>{customerMap.get(deal.customer_id) || "Customer"}</strong><small>{deal.product || "New opportunity"}</small></span><strong className="deal-value">{formatCurrency(deal.value_paise)}</strong></button>
          {expanded === deal.id && <div className="deal-details"><span>Quantity <strong>{deal.quantity ?? "—"}</strong></span><span>Deliver by <strong>{formatDate(deal.expected_delivery)}</strong></span></div>}
          <div className="deal-card-footer"><label className="sr-only" htmlFor={`stage-${deal.id}`}>Change stage</label><select id={`stage-${deal.id}`} value={deal.stage} onChange={(event) => void updateStage(deal.id, event.target.value)}>{stages.map((option) => <option key={option}>{option}</option>)}</select><button className="icon-button" aria-label="Show deal details" onClick={() => setExpanded(expanded === deal.id ? null : deal.id)}><ChevronDown size={16} className={expanded === deal.id ? "rotate" : ""} /></button></div>
        </article>)}</section>;
      })}</div>}
  </div>;
}

function FollowupsPage({ notify }: { notify: (message: string) => void }) {
  const [tab, setTab] = useState<"pending" | "overdue" | "done">("pending");
  const [followups, setFollowups] = useState<Followup[]>([]);
  const [customersUnavailable, setCustomersUnavailable] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const [followupResult, customerResult] = await Promise.all([
        api<{ followups: Followup[] }>(`/followups?status=${tab}`),
        api<{ customers: Customer[] }>("/customers").catch(() => null)
      ]);
      setCustomersUnavailable(!customerResult);
      const names = new Map((customerResult?.customers || []).map((customer) => [customer.id, customer.name]));
      setFollowups(followupResult.followups.map((item) => ({ ...item, customerName: names.get(item.customer_id) || "Customer" })));
    } catch (err) { setError(err instanceof Error ? err.message : "Could not load follow-ups."); }
    finally { setLoading(false); }
  }, [tab]);
  useEffect(() => { void load(); }, [load]);
  async function complete(id: string) {
    try { await api(`/followups/${id}/complete`, { method: "PATCH", body: JSON.stringify({}) }); notify("Follow-up marked done"); await load(); }
    catch (err) { setError(err instanceof Error ? err.message : "Could not complete follow-up."); }
  }
  const list = tab === "overdue" ? followups.filter((item) => item.overdue) : followups;
  return <div className="page">
    <PageHeader eyebrow="KEEP YOUR WORD" title="Follow-ups" description="Small promises. Strong relationships." />
    <div className="segmented-control" role="tablist">{(["pending", "overdue", "done"] as const).map((item) => <button role="tab" aria-selected={tab === item} className={tab === item ? "selected" : ""} key={item} onClick={() => setTab(item)}>{item[0].toUpperCase() + item.slice(1)}</button>)}</div>
    {error && <ErrorState error={error} retry={() => void load()} />}
    {customersUnavailable && <p className="muted">Customer names are temporarily unavailable; follow-ups are still shown.</p>}
    {loading ? <SkeletonRows /> : list.length === 0 ? <EmptyState title={tab === "done" ? "Nothing completed yet" : "No follow-ups here"} text={tab === "pending" ? "Log an interaction to create a follow-up." : "You’re all caught up."} /> :
      <div className="data-card followup-list">{list.map((task) => <article className={`followup-row ${task.overdue ? "is-overdue" : ""}`} key={task.id}>
        {task.status === "Pending" ? <button className="check-button" aria-label={`Complete ${task.title}`} onClick={() => void complete(task.id)}><Check size={14} /></button> : <span className="completed-icon"><Check size={14} /></span>}
        <div className="followup-main"><strong>{task.title}</strong><span>{task.customerName} · {formatDate(task.due_date)}</span></div>
        {task.overdue && <span className="badge badge-red">Overdue</span>}
        <a className="icon-button calendar-link" href={`/api/followups/${task.id}/ics`} aria-label={`Download calendar event for ${task.title}`}><ArrowUpRight size={16} /></a>
      </article>)}</div>}
  </div>;
}

function PageHeader({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: ReactNode }) {
  return <div className="page-heading"><div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1><p className="muted">{description}</p></div>{action}</div>;
}
function EmptyState({ title, text }: { title: string; text: string }) {
  return <div className="empty-state"><span className="empty-mark"><AudioLines size={20} /></span><strong>{title}</strong><p>{text}</p></div>;
}
function SkeletonRows() {
  return <div className="skeleton-list" aria-label="Loading"><div /><div /><div /></div>;
}

export default App;
