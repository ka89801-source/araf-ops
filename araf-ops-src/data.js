/* ==========================================================
   أعراف — مركز العمليات | بيانات حية من المنصة الأصلية
   تُحمّل السجلات بعد التحقق من جلسة الإدارة
   ========================================================== */
const TODAY = new Date();

/* ---------- الفريق ---------- */
const TEAM = [];
let ME = null;

/* ---------- الحالات والأولويات والدفع ---------- */
const ST = {
  new: { l: 'جديد', c: '#3B6C8C', b: 'b-blue' },
  pending: { l: 'بانتظار التوزيع', c: '#AE7B22', b: 'b-amber' },
  assigned: { l: 'مسند لموظف', c: '#6A5A8C', b: 'b-ghost' },
  contacted: { l: 'تم التواصل', c: '#3D7759', b: 'b-green' },
  waiting: { l: 'بانتظار مستندات', c: '#C9A96E', b: 'b-gold' },
  progress: { l: 'قيد التنفيذ', c: '#1B3A4B', b: 'b-navy' },
  review: { l: 'قيد المراجعة', c: '#7FA3B8', b: 'b-blue' },
  done: { l: 'مكتمل', c: '#3D7759', b: 'b-green' },
  closed: { l: 'مغلق', c: '#A3ADB3', b: 'b-ghost' },
  cancelled: { l: 'ملغي', c: '#B3452D', b: 'b-red' },
};
const OPEN_ST = ['new', 'pending', 'assigned', 'contacted', 'waiting', 'progress', 'review'];
const PRI = {
  high: { l: 'عالي الخطورة', c: '#B3452D', b: 'b-red', o: 0 },
  urgent: { l: 'عاجل', c: '#C4643F', b: 'b-red', o: 1 },
  imp: { l: 'مهم', c: '#AE7B22', b: 'b-amber', o: 2 },
  normal: { l: 'عادي', c: '#A3ADB3', b: 'b-ghost', o: 3 },
};
const PAY = {
  paid: { l: 'مدفوع', b: 'b-green' },
  pending: { l: 'بانتظار التحقق', b: 'b-amber' },
  manual_pending: { l: 'بانتظار الدفع', b: 'b-amber' },
  pending_quote: { l: 'بانتظار التسعير', b: 'b-gold' },
  unpaid: { l: 'غير مدفوع', b: 'b-red' },
};
const SRC = {
  external_direct:'طلب خارجي', direct_services: 'الخدمات المباشرة', cases: 'طلبات التوكيل', custom_case: 'قضية غير مدرجة', custom_service: 'خدمة غير مدرجة',
  support_ticket: 'محوّل من الدعم', subscription: 'باقة منشأة', ai_assistant: 'المساعد القانوني',
  whatsapp: 'واتساب', call: 'اتصال', instagram: 'إنستغرام', linkedin: 'لينكدإن', referral: 'إحالة', old_customer: 'عميل سابق',
};
const EXT_SRC = ['whatsapp', 'call', 'instagram', 'linkedin', 'referral', 'old_customer'];

/* ---------- الخدمات المباشرة ---------- */
const SERVICES = [
  { key: 'consultation', name: 'استشارة قانونية', price: 200, c: '#3B6C8C' },
  { key: 'case_study', name: 'طلب دراسة قضية', price: 400, c: '#C9A96E' },
  { key: 'contract_review', name: 'مراجعة عقد', price: 300, c: '#6A5A8C' },
  { key: 'contract_draft', name: 'صياغة عقد', price: 700, c: '#3D7759' },
  { key: 'najiz', name: 'خدمات ناجز', price: 300, c: '#C4643F' },
  { key: 'memo', name: 'إعداد مذكرة قانونية', price: 500, c: '#7FA3B8' },
  { key: 'official_letter', name: 'صياغة خطاب رسمي', price: 400, c: '#8A6AA0' },
  { key: 'gov_violation', name: 'الاعتراض على مخالفة حكومية', price: 500, c: '#4D8A6A' },
  { key: 'lawsuit_draft', name: 'تجهيز صحيفة دعوى', price: 600, c: '#97773C' },
  { key: 'court_session', name: 'حضور جلسة قضائية نيابة عن العميل', price: 300, c: '#AE7B22' },
  { key: 'execution_request', name: 'تقديم طلب تنفيذ عبر ناجز', price: 300, c: '#3B6C8C' },
  { key: 'custom_service', name: 'طلب خدمة غير مدرجة', price: null, c: '#A3ADB3' },
];
const CASE_TYPES = [
  { key: 'alimony_case', name: 'قضية نفقة', price: 3800, c: '#C9A96E' },
  { key: 'custody_case', name: 'قضية حضانة', price: 3800, c: '#6A5A8C' },
  { key: 'child_visitation_case', name: 'قضية زيارة أبناء', price: 3800, c: '#3D7759' },
  { key: 'labor_case', name: 'قضية عمالية', price: 4000, c: '#C4643F' },
  { key: 'financial_claim_upto_100k', name: 'مطالبة مالية حتى 100 ألف', price: 4000, c: '#7FA3B8' },
  { key: 'khula_case', name: 'طلب خلع', price: 3800, c: '#8A6AA0' },
  { key: 'marriage_annulment_case', name: 'قضية فسخ نكاح', price: 4000, c: '#4D8A6A' },
  { key: 'vehicle_damage_claim', name: 'مطالبة بأضرار مركبة', price: 4000, c: '#97773C' },
  { key: 'custom_case', name: 'طلب توكيل في قضية غير مدرجة', price: null, c: '#A3ADB3' },
];
const LEGACY_SERVICES = [
  { key: 'tahaqaq_answer', name: 'أعراف تحقّق — إجابة قانونية', price: 49, c: '#C9A96E' },
  { key: 'tahaqaq_document', name: 'أعراف تحقّق — صحيفة أو مذكرة', price: 99, c: '#3B6C8C' },
  { key: 'tahaqaq_path', name: 'أعراف تحقّق — مسار القضية', price: 99, c: '#1B3A4B' },
  { key: 'tahaqaq_contract', name: 'أعراف تحقّق — عقد أو اتفاقية', price: 99, c: '#6A5A8C' },
  { key: 'tahaqaq_full', name: 'أعراف تحقّق — ملف القضية كاملًا', price: 299, c: '#3D7759' },
];
const LEGACY_CASES = [
  { key: 'commercial', name: 'قضية تجارية', price: 400, c: '#1B3A4B' },
  { key: 'family', name: 'قضية أحوال شخصية', price: 400, c: '#C9A96E' },
  { key: 'realestate', name: 'قضية عقارية', price: 400, c: '#7FA3B8' },
  { key: 'execution', name: 'قضية تنفيذ', price: 400, c: '#97773C' },
  { key: 'admin', name: 'قضية إدارية', price: 400, c: '#6A5A8C' },
  { key: 'financial', name: 'مطالبة مالية', price: 400, c: '#3D7759' },
];
const CATALOG = [...SERVICES, ...CASE_TYPES];
const HISTORICAL = [...LEGACY_SERVICES,...LEGACY_CASES];
const ALL_TYPES = [...CATALOG,...HISTORICAL];
const SV = k => ALL_TYPES.find(s=>s.key===k) || {name:k,price:null,c:'#A3ADB3'};
const SERVICE_ALIASES = {
  legal_consultation:'consultation',contract_drafting:'contract_draft',najiz_services:'najiz',
  legal_memo:'memo',government_violation_objection:'gov_violation',statement_of_claim:'lawsuit_draft',
  hearing_attendance:'court_session',labor:'labor_case','طلب خدمة غير موجودة':'custom_service',
  'طلب قضية غير موجودة':'custom_case','خدمات منصة ناجز':'najiz','حضور جلسة قضائية':'court_session',
  'اعتراض على مخالفة حكومية':'gov_violation','استشارة قانونية هاتفية':'consultation',
  'رفع دعوى':'lawsuit_draft','طلب تنفيذ عبر ناجز':'execution_request',
  'التوكيل في القضايا':'case_representation','طلب دراسة قضية والتوكيل فيها':'case_study','دراسة قضية والتوكيل':'case_study'
};
function serviceKey(value){
  const text=String(value || '').trim();
  return ALL_TYPES.find(s=>s.key===text || s.name===text)?.key || (Object.hasOwn(SERVICE_ALIASES,text)?SERVICE_ALIASES[text]:text);
}
const SERVICE_FALLBACK_NAMES = {custom_service:'خدمة مخصصة — الاسم غير محدد',general:'خدمة غير محددة',
  direct_services:'خدمة مباشرة — الاسم غير محدد','الخدمات المباشرة':'خدمة مباشرة — الاسم غير محدد',
  case_representation:'توكيل قضية — النوع غير محدد',ai_assistant:'المساعد القانوني'};
function resolveService(row) {
  const type=serviceKey(row.service_type),name=String(row.service_name || '').trim(),byName=serviceKey(name);
  const isCase=k=>[...CASE_TYPES,...LEGACY_CASES].some(s=>s.key===k);
  const isDirect=k=>[...SERVICES,...LEGACY_SERVICES].some(s=>s.key===k);
  const cases=type==='case_representation' || isCase(type) ||
    (!isDirect(type) && (isCase(byName) || ['cases','custom_case'].includes(row.source)));
  let key=type;
  if(type==='case_representation')key=isCase(byName)?byName:'custom_case';
  else if(!isCase(type)&&!isDirect(type)) key=cases?(isCase(byName)?byName:'custom_case'):(isDirect(byName)?byName:type||byName||'general');
  const label=name || type || key;
  const display=Object.hasOwn(SERVICE_FALLBACK_NAMES,label)?SERVICE_FALLBACK_NAMES[label]:
    (/^[a-z][a-z0-9_]*$/i.test(label)?ALL_TYPES.find(s=>s.key===serviceKey(label))?.name || name || 'خدمة غير محددة':label);
  return {service:key,service_name:display,kind:cases?'cases':'direct'};
}
function intakeSource(row) {
  if(EXT_SRC.includes(row.ops_channel))return row.ops_channel;
  const old=/^طلب خارجي — المصدر: ([^\n]+)/.exec(row.details || '');
  return (old && EXT_SRC.find(k=>SRC[k]===old[1].trim())) || row.source || 'direct_services';
}
function catalogSelection(key,custom,amount,payment='manual_pending'){
  const item=CATALOG.find(s=>s.key===key);
  if(!item)throw new Error('اختر تصنيف الطلب');
  const name=item.price===null?String(custom||'').trim():item.name;
  if(!name || name.length>120)throw new Error('أدخل اسم الخدمة أو القضية حتى 120 حرفًا');
  const raw=String(amount??'').trim();
  if(!raw && item.price!==null)throw new Error('أدخل السعر');
  if(raw && !/^\d{1,9}(?:\.\d{1,2})?$/.test(raw))throw new Error('أدخل سعرًا صحيحًا بالريال');
  if(!['manual_pending','pending','paid','pending_quote'].includes(payment))throw new Error('راجع حالة الدفع');
  if(!raw && payment==='paid')throw new Error('أدخل المبلغ المدفوع');
  const cases=CASE_TYPES.includes(item);
  return {type:cases?'case_representation':key,name,price:Number(raw),cases,
    payment:!raw?'pending_quote':payment==='pending_quote'?'manual_pending':payment};
}

/* اتفاقية مستوى الخدمة الداخلية (مقترحة في هذا النموذج) */
const SLA = { assign: 4, contact: 24, close: 72, remind: 48 };


/* ---------- الطلبات ---------- */
const REQUESTS = [];

/* ---------- المنشآت (أعراف للأعمال) ---------- */
const BIZ_SERVICES = {
  consult: 'استشارة قانونية', contracts: 'صياغة أو مراجعة عقد', letters: 'صياغة أو مراجعة خطاب أو إنذار', najiz: 'رفع طلب عبر ناجز',
  violations: 'اعتراض على مخالفة حكومية', governance: 'إعداد أو مراجعة عمل حوكمة', memos: 'إعداد مذكرة قانونية',
  risk_review: 'مراجعة قانونية شهرية', negotiation: 'حضور اجتماع تفاوضي عن بُعد', general: 'طلب قانوني آخر',
};
const PLANS = {
  asas: { key: 'asas', name: 'أعراف أساس', price: 500, c: '#3B6C8C', quota: { consult: 3, contracts: 2, letters: 2, najiz: 2, violations: 1, governance: 0, memos: 0, risk_review: 0, negotiation: 0, general: 0 } },
  numu: { key: 'numu', name: 'أعراف نمو', price: 2500, c: '#C9A96E', quota: { consult: 10, contracts: 5, letters: 5, najiz: 5, violations: 3, governance: 3, memos: 0, risk_review: 0, negotiation: 0, general: 0 } },
  plus: { key: 'plus', name: 'أعراف بلس', price: 5000, c: '#1B3A4B', quota: { consult: -1, contracts: 10, letters: 10, najiz: 10, violations: 6, governance: 6, memos: 3, risk_review: 1, negotiation: 1, general: 0 } },
};
const BIZ_ST = {
  new: { l: 'جديد', c: '#3B6C8C', b: 'b-blue' }, under_review: { l: 'قيد المراجعة', c: '#7FA3B8', b: 'b-blue' },
  in_progress: { l: 'قيد التنفيذ', c: '#1B3A4B', b: 'b-navy' }, awaiting_client: { l: 'بانتظار رد المنشأة', c: '#AE7B22', b: 'b-amber' },
  completed: { l: 'مكتمل', c: '#3D7759', b: 'b-green' }, cancelled: { l: 'ملغي', c: '#B3452D', b: 'b-red' },
};
const ENTITIES = [];
const BIZ_REQUESTS = [];

/* طلبات تفعيل المنشآت */
const ACT_ST = { new: { l: 'جديد', b: 'b-blue' }, contacted: { l: 'تم التواصل', b: 'b-amber' }, activated: { l: 'مفعّل', b: 'b-green' }, closed: { l: 'مرفوض / مغلق', b: 'b-ghost' } };
const ACTIVATIONS = [];

/* ---------- الدعم الفني ---------- */
const TICKETS = [];

/* ---------- سجل النشاط والإشعارات ---------- */
const LOG = [];
const NOTIFS = [];

/* سلاسل للرسوم */
const DAY_LABELS = [];
const TREND_IN = [];
const TREND_CLOSED = [];
const MONTHS = [];
const REV_MONTH = [];
