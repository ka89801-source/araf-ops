/* Existing backend plus optional, authenticated v2 RPCs on the same database. */
(function (root) {
  'use strict';
  class LiveStore {
    constructor(db, auth, api) { this.db = db; this.auth = auth; this.api = api; this.user = null; this.rows = {}; }
    async verify() {
      const profile = await this.api('ops-business-session');
      if (!profile.ok || !profile.admin?.active || !profile.user?.id) throw new Error('تعذر التحقق من صلاحية الحساب');
      this.user = { id: profile.admin.employee_id || profile.user.id, auth_user_id: profile.user.id,
        name: profile.admin.display_name, email: profile.user.email, role: profile.admin.role };
      return this.user;
    }
    requireUser(admin = false) {
      if (!this.user) throw new Error('سجّل الدخول أولًا');
      if (admin && !['admin', 'manager'].includes(this.user.role)) throw new Error('هذا الإجراء متاح للإدارة');
    }
    async all(table, filters = {}, fields = '*', limit = Infinity) {
      this.requireUser(); const rows = [], size = 500;
      for (let start = 0; ; start += size) {
        let q = this.db.from(table).select(fields).order('created_at', { ascending: false }).order('id', { ascending: false });
        for (const [key, val] of Object.entries(filters)) q = q.eq(key, val);
        const { data, error } = await q.range(start, Math.min(start + size,limit) - 1);
        if (error) throw new Error(error.message || 'تعذر تحميل البيانات');
        if (!Array.isArray(data)) throw new Error('استجابة بيانات غير صالحة');
        rows.push(...data); if (data.length < size || rows.length>=limit) break;
      }
      return rows;
    }
    async requests(delta=false) {
      this.requireUser();
      const filter = ['admin', 'manager'].includes(this.user.role) ? {} : { assigned_to: this.user.id };
      if(!delta)return this.all('ops_v2_order_list',filter);
      const versions=await this.all('service_requests',filter,'id,updated_at');
      const changed=versions.filter(v=>!this.rows[v.id] || !v.updated_at || this.rows[v.id].updated_at!==v.updated_at);
      if(!changed.length && versions.length===Object.keys(this.rows).length)return null;
      const fresh=new Map();
      for(let i=0;i<changed.length;i+=80){
        let q=this.db.from('ops_v2_order_list').select('*').in('id',changed.slice(i,i+80).map(v=>v.id));
        if(filter.assigned_to)q=q.eq('assigned_to',filter.assigned_to);
        const {data,error}=await q;
        if(error||!Array.isArray(data))throw new Error(error?.message||'تعذرت مزامنة الطلبات');
        for(const row of data)fresh.set(row.id,row);
      }
      return versions.map(v=>fresh.get(v.id) || (v.updated_at===this.rows[v.id]?.updated_at?this.rows[v.id]:null)).filter(Boolean);
    }
    async attachments(id){
      this.requireUser();
      const row=this.rows[id];
      if(!row)return [];
      if(Object.hasOwn(row,'attachments'))return row.attachments||[];
      const {data,error}=await this.db.from('service_requests').select('attachments,updated_at').eq('id',id).maybeSingle();
      if(error || !data || row!==this.rows[id] || data.updated_at!==row.updated_at)throw new Error('تعذر تحميل المرفقات. حدّث الطلب');
      row.attachments=Array.isArray(data.attachments)?data.attachments:[];
      return row.attachments;
    }
    deferredAudit(...args){
      return this.audit(...args).catch(()=> 'حُفظ التغيير، لكن تعذر تسجيل النشاط');
    }
    async audit(id, action, description) {
      this.requireUser();
      // Columns verified against the existing production table; no schema migration.
      const actionType = ({assign:'assigned',close:'closed',status_change:'status_changed',note:'note_added'})[action] || action;
      const activity = {id:crypto.randomUUID(), request_id:id, action_type:actionType,
        description, actor_id:this.user.id,
        created_at:new Date().toISOString()};
      const { error } = await this.db.from('request_activity_log').insert(activity);
      if (error) return 'حُفظ التغيير، لكن تعذر تسجيل النشاط: '+(error.message || error.code || 'رفض الخادم التسجيل');
      // Publish only after the database confirms the insert.
      try { this.onActivity?.(activity); } catch (_) { /* A rendering error must not reclassify a saved audit as failed. */ }
      return '';
    }
    async patchRequest(id, changes, action = 'status_change', description = 'تحديث الطلب', options = {}) {
      this.requireUser(); const row = this.rows[id];
      if (!row) throw new Error('حدّث القائمة ثم أعد المحاولة');
      if (!['admin', 'manager'].includes(this.user.role) && row.assigned_to !== this.user.id) throw new Error('الطلب غير مسند إليك');
      if (['assigned_to','assigned_by','assigned_at','price','payment_status','service_type','service_name'].some(key => Object.hasOwn(changes, key))) this.requireUser(true);
      const allowed = new Set(['status','priority','price','payment_status','assigned_to','assigned_by','assigned_at',
        'service_type','service_name','contacted_at','closed_at','closed_by','notes','case_current_stage','case_last_session_summary',
        'case_sessions_count','case_next_action','case_next_session_at','case_followup_updated_at','case_followup_updated_by','case_followup_updated_by_name']);
      for (const key of Object.keys(changes)) if (!allowed.has(key)) throw new Error('حقل غير مسموح');
      let q = this.db.from('service_requests').update({ ...changes, updated_at: new Date().toISOString() }).eq('id', id);
      // Compare the version read by the editor. Never overwrite a concurrent update silently.
      q = row.updated_at ? q.eq('updated_at', row.updated_at) : q.is('updated_at', null);
      const { data, error } = await q.select('*').maybeSingle();
      if (error) throw new Error(error.message || 'تعذر حفظ التغيير');
      if (data && String(data.id)!==String(id)) throw new Error('لم يؤكد الخادم هوية الطلب');
      if (!data) { const conflict = new Error('تغيّر الطلب أو لم تُمنح صلاحية الحفظ. حدّث القائمة ثم أعد المحاولة.'); conflict.code = 'REQUEST_CONFLICT'; throw conflict; }
      this.rows[id] = data;
      const audit = this.deferredAudit(id,action,description);
      return options.deferAudit!==false ? { data, audit } : { data, warning: await audit };
    }
    async changeService(id, service, reason) {
      this.requireUser();
      const row = this.rows[id];
      if (!row) throw new Error('حدّث الطلب ثم أعد المحاولة');
      if (!service || typeof service.type !== 'string' || !service.type.trim() || service.type.length>120 ||
        typeof service.name !== 'string' || !service.name.trim() || service.name.length>160 ||
        !Number.isFinite(service.price) || service.price<0 || !reason?.trim() || reason.length>1000)
        throw new Error('اختر نوع الطلب واكتب سبب التغيير');
      return this.patchRequest(id, {service_type:service.type,service_name:service.name.trim(),price:service.price,...(row.payment_status==='pending_quote'?{payment_status:'manual_pending'}:{})},
        'status_change', 'تغيير نوع الطلب من «'+(row.service_name || row.service_type || '')+'» إلى «'+service.name.trim()+'»؛ السعر '+row.price+' ← '+service.price+' ر.س — '+reason.trim(), {deferAudit:true});
    }
    async closeRequest(id, status, note) {
      this.requireUser();
      if (!['done','closed','cancelled'].includes(status) || !note.trim()) throw new Error('اختر نتيجة الإغلاق واكتب ملاحظة');
      const original = this.rows[id];
      if (!original) throw new Error('حدّث القائمة ثم أعد المحاولة');
      const save = () => {
        const at = new Date().toISOString();
        const notes = Array.isArray(this.rows[id].notes) ? this.rows[id].notes : [];
        return this.patchRequest(id, {status,
          notes: [...notes, {by:this.user.name, by_id:this.user.id, at, text:note.trim(), kind:'closure', closure_status:status}],
          closed_at:at, closed_by:this.user.id}, 'close', 'إغلاق الطلب', {deferAudit:true});
      };
      try { return await save(); }
      catch (error) {
        if (error.code !== 'REQUEST_CONFLICT') throw error;
        const {data:latest,error:readError} = await this.db.from('service_requests').select('*').eq('id',id).maybeSingle();
        if (readError || !latest || latest.updated_at===original.updated_at) throw error;
        // Keep notes and other unrelated updates, but never close over a change
        // to the outcome, assigned employee, price, payment or closure itself.
        const protectedFields = ['status','assigned_to','assigned_by','assigned_at','price','payment_status','service_type','service_name','closed_at','closed_by','closing_note'];
        if (protectedFields.some(key => (latest[key] ?? null) !== (original[key] ?? null))) {
          throw new Error('تغيّرت حالة الطلب أو قيمته أو إسناده؛ حدّث الطلب وراجعه قبل الإقفال');
        }
        this.rows[id] = latest;
        return save();
      }
    }
    async assignRequest(id, employeeId) {
      this.requireUser(true);
      const original = this.rows[id];
      if (!original || !employeeId) throw new Error('تعذر العثور على الطلب أو الموظف؛ حدّث القائمة');
      const save = () => this.patchRequest(id, {
        assigned_to: employeeId, assigned_by: this.user.id, assigned_at: new Date().toISOString(),
        ...(['new','pending'].includes(this.rows[id].status) ? { status: 'assigned' } : {})
      }, 'assign', 'إسناد الطلب', { deferAudit: true });
      try { return await save(); }
      catch (error) {
        if (error.code !== 'REQUEST_CONFLICT') throw error;
        const { data: latest, error: readError } = await this.db.from('service_requests').select('*').eq('id', id).maybeSingle();
        if (readError || !latest || latest.updated_at===original.updated_at) throw error;
        // Retry once only when unrelated fields changed. A competing assignment
        // or status change must be reviewed, never silently overwritten.
        if (['assigned_to','assigned_by','assigned_at','status'].some(key => (latest[key] ?? null) !== (original[key] ?? null))) {
          throw new Error('تغيّر إسناد الطلب أو حالته لدى مستخدم آخر. حدّث القائمة وراجع الطلب قبل الإسناد.');
        }
        this.rows[id] = latest;
        return save();
      }
    }
    async addNote(id, text) {
      if (!text.trim()) throw new Error('اكتب الملاحظة');
      const row = this.rows[id];
      return this.patchRequest(id, { notes: [...(Array.isArray(row?.notes) ? row.notes : []),
        { by: this.user.name, by_id: this.user.id, at: new Date().toISOString(), text: text.trim() }] }, 'note', 'إضافة ملاحظة');
    }
    async insert(table, payload, admin = false) {
      this.requireUser(admin || table==='service_requests');
      if (!['service_requests','employees','support_tickets','ops_reset_requests'].includes(table)) throw new Error('جدول غير مسموح');
      const { data, error } = await this.db.from(table).insert(payload).select('*').single();
      if (error || !data?.id) throw new Error(error?.code==='23505'?'سبق تسجيل الطلب. حدّث القائمة للتحقق':error?.message || 'لم يؤكد الخادم الحفظ');
      return data;
    }
    async convertTicket(id, service, name, price, payment) {
      this.requireUser();
      if (!Number.isFinite(price) || price < 0) throw new Error('السعر غير صالح');
      this.requireUser(true);
      const { data, error } = await this.db.rpc('ops_v2_convert_ticket', {
        p_ticket_id: id, p_service_type: service, p_service_name: name, p_price: price,
        p_payment_status: payment });
      if (error || data?.ok!==true) throw new Error(error?.message || 'تعذر تأكيد التحويل'); return data;
    }
    async closeTicket(ticket) {
      this.requireUser();
      const status=ticket?.dbStatus;
      if (!ticket?.id || !['open','pending','new'].includes(status))
        throw new Error('راجع حالة التذكرة قبل إغلاقها');
      const verifySaved=row=>{
        if(String(row?.id)!==String(ticket.id) || row?.status!=='closed')
          throw new Error('استجابة إغلاق غير مطابقة. حدّث قائمة الدعم');
        return {id:ticket.id,status:'closed',already_closed:row.already_closed===true};
      };
      const manager=['admin','manager'].includes(this.user.role);
      if(manager){
        const {data,error}=await this.db.rpc('ops_v2_close_ticket',{p_ticket_id:String(ticket.id),p_status:status});
        if(!error)return verifySaved(data);
        // An old installation may still use direct writes. Never retry a denied
        // or unconfirmed operation using a different authorization path.
        if(error.code!=='PGRST202')throw new Error(error.message || 'تعذر تأكيد إغلاق التذكرة');
      }
      const {data:saved,error}=await this.db.from('support_tickets').update({status:'closed'})
        .eq('id',ticket.id).eq('status',status).select('id,status').maybeSingle();
      if(error)throw new Error(error.message || 'تعذر حفظ الإغلاق');
      if(saved)return verifySaved(saved);
      const {data:latest,error:readError}=await this.db.from('support_tickets')
        .select('id,status').eq('id',ticket.id).maybeSingle();
      if(readError||!latest||String(latest.id)!==String(ticket.id))
        throw new Error('تعذرت قراءة التذكرة للتحقق من الإغلاق. حدّث القائمة');
      if(latest.status==='closed')return verifySaved({...latest,already_closed:true});
      if(latest.status==='converted')throw new Error('سبق تحويل التذكرة إلى طلب. حدّث القائمة');
      if(latest.status!==status)throw new Error('تغيّرت حالة التذكرة. حدّث القائمة ثم راجعها');
      throw new Error(manager?'التذكرة لا تزال مفتوحة. يلزم تفعيل دالة إغلاق الدعم في Supabase':'التذكرة لا تزال مفتوحة. راجع صلاحية الإغلاق مع الإدارة');
    }
    async pendingDeletes() {
      this.requireUser();
      if(!['admin','manager'].includes(this.user.role))return [];
      const rows=await this.all('request_delete_requests',{status:'pending'},
        'id,request_id,requested_by,requested_by_name,status,created_at');
      if(!Array.isArray(rows)||rows.some(row=>!row?.id||!row.request_id||row.status!=='pending'))
        throw new Error('تعذر التحقق من طلبات الحذف المعلّقة');
      return rows.map(row=>({...row,is_mine:String(row.requested_by)===String(this.user.id) ||
        (!!this.user.auth_user_id && String(row.requested_by)===this.user.auth_user_id)}));
    }
    async requestDelete(id,reason){
      this.requireUser(true);
      if(!reason.trim())throw new Error('اكتب سبب الحذف');
      const result=await this.v2Rpc('ops_v2_delete_request',{p_id:id,p_reason:reason,p_pending:null,p_version:this.rows[id]?.updated_at??null});
      if(result.pending?.status!=='pending'||String(result.pending.request_id)!==String(id)||!result.pending.id)throw new Error('لم يؤكد الخادم طلب الحذف');
      return result;
    }
    async approveDelete(request) {
      this.requireUser(true);
      if (!request?.id || request.status !== 'pending' || request.is_mine===true || String(request.requested_by)===String(this.user.id)) throw new Error('يلزم اعتماد طلب الحذف من مستخدم آخر');
      const result=await this.v2Rpc('ops_v2_delete_request',{p_id:request.request_id,p_pending:request.id,p_reason:null,p_version:this.rows[request.request_id]?.updated_at??null});
      if(result.deleted!==true||String(result.id)!==String(request.request_id))throw new Error('لم يؤكد الخادم الحذف');
      return result;
    }
    async v2Rpc(name, payload = {}) {
      this.requireUser();
      const { data, error } = await this.auth.rpc(name, payload);
      if (error) {
        if (['PGRST202','42P01','42883'].includes(error.code)) throw new Error('هذه الميزة بانتظار تفعيل إضافة الإصدار الجديد في قاعدة البيانات');
        throw new Error(error.message || 'تعذر إتمام الإجراء');
      }
      if (data == null) throw new Error('لم يؤكد الخادم الإجراء');
      return data;
    }
    async messages() {
      const rows = []; let before = null;
      for (;;) {
        const page = await this.v2Rpc('ops_v2_list_messages', { p_before: before });
        if (!Array.isArray(page)) throw new Error('استجابة رسائل غير صالحة');
        rows.push(...page); if (page.length < 200) return rows;
        before = page[page.length - 1].id;
      }
    }
    sendMessage(to, subject, body, urgent, nonce) {
      this.requireUser();
      if (!to || to === this.user.id) throw new Error('اختر موظفًا آخر');
      if (!body.trim() || body.trim().length > 4000 || subject.trim().length > 120) throw new Error('اكتب رسالة حتى ٤٠٠٠ حرف وموضوعًا حتى ١٢٠ حرفًا');
      return this.v2Rpc('ops_v2_send_message', { p_recipient: to, p_subject: subject.trim() || 'رسالة', p_body: body.trim(), p_urgent: !!urgent, p_nonce: nonce });
    }
    async notifyUrgentMessage(id) {
      this.requireUser();
      const result = await this.api('ops-notify-urgent-message', {id:String(id)});
      if (!result?.ok || String(result.id)!==String(id) || result.email_status!=='accepted')
        throw new Error('لم تؤكد خدمة البريد إرسال التنبيه');
      return result;
    }
    async sentMessages() {
      this.requireUser();const rows=[];let before=null;
      for (;;) {
        const result=await this.api('ops-sent-messages',{before});
        if (!Array.isArray(result?.messages)) throw new Error('تعذر قراءة رسائلك المرسلة');
        rows.push(...result.messages);
        if(result.messages.length<200)return rows;
        const next=String(result.messages.at(-1).id);
        if(next===before)throw new Error('تعذر متابعة تحميل الرسائل');
        before=next;
      }
    }
    async deleteMessage(id) {
      this.requireUser();
      const result = await this.api('ops-delete-message', {id:String(id)});
      if (!result?.ok || String(result.id) !== String(id)) throw new Error('لم يؤكد الخادم حذف الرسالة');
      return result;
    }
    readMessage(id) { return this.v2Rpc('ops_v2_read_message', { p_id: id }); }
    deleteEntity(entity, confirmation) {
      this.requireUser(true);
      if (!entity?.id || !entity.code || confirmation.trim() !== entity.code) throw new Error('اكتب رمز المنشأة كما يظهر لتأكيد الحذف');
      return this.v2Rpc('ops_v2_delete_entity', { p_entity_id: entity.id, p_confirm_code: confirmation.trim(), p_expected_updated_at: entity.updated_at || null });
    }
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { LiveStore };
  else root.ArafLiveStore = LiveStore;
})(typeof window !== 'undefined' ? window : globalThis);
