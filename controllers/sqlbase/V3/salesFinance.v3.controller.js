const { Op } = require("sequelize");
const sequelize = require("../../../config/sqlcon");
const Voucher = require(
  "../../../model/SQL_Model/V3MODEL/SalesVoucher"
);
const pdf = require("../../../utils/salesVoucherPdf");
const { sql,scope,banks,modes,input,ensure,id,str,date,money,todayIST } = require("../../../utils/salesVoucher");

const api = fn => async (req,res) => {
  try {
    res.set("Cache-Control","private, no-store");
    await fn(req,res,scope(req));
  } catch(e) {
    if(res.headersSent) return res.destroy(e);
    const conflict=["23505","23503","40P01","40001"].includes(e.original?.code);
    if(!e.status&&!conflict) console.error("Sales finance",e.name,e.original?.code);
    res.status(e.status||(conflict?409:500)).json({success:false,
      message:e.status?e.message:conflict?"Duplicate reference or data conflict":"Sales finance request failed"});
  }
};
const ok=(res,data,status=200)=>res.status(status).json({success:true,data});
function page(q) {
  const page=id(q.page??1),limit=id(q.limit??20);
  ensure(page<=100000&&limit<=100,"Pagination limit exceeded");
  return {page,limit,offset:(page-1)*limit};
}
function range(q) {
  const from=q.from?date(q.from):null,to=q.to?date(q.to):null;
  ensure(!from||!to||from<=to,"Invalid date range");
  return {from,to};
}
const pagination=({page,limit},total)=>({page,limit,total,total_pages:Math.ceil(total/limit)});

// Historical paid invoices without matching receipts are flagged, never offered for collection.
const base=`
  SELECT i.id invoice_id,i.invoice_no,i.sales_order_id,so.so_number,i.client_id,i.branch_id,
    b.company_id,b.name store_name,b.code store_code,c.name customer_name,c.client_code,
    c.address customer_address,c.gst_number customer_gstin,
    coalesce(to_jsonb(co)->>'company_name',to_jsonb(co)->>'name') company_name,
    coalesce(to_jsonb(co)->>'registered_office',to_jsonb(co)->>'address') company_address,
    coalesce(to_jsonb(co)->>'gstin',to_jsonb(co)->>'gst_number') company_gstin,
    coalesce(to_jsonb(co)->>'cin',to_jsonb(co)->>'cin_no') company_cin,
    coalesce(nullif(to_jsonb(i)->>'invoice_date','')::date,
      (coalesce((to_jsonb(i)->>'reviewed_at')::timestamptz,i.created_at::timestamptz)
       AT TIME ZONE 'Asia/Kolkata')::date) invoice_date,
    round(i.total_amount::numeric,2) invoice_amount,
    v.approved_amount,v.pending_approval_amount,v.received_amount,
    CASE WHEN i.status::text='paid' THEN 0 ELSE greatest(round(i.total_amount::numeric,2)-v.received_amount,0) END due_amount,
    (i.status::text='paid' AND v.approved_amount<>round(i.total_amount::numeric,2)) requires_reconciliation,
    CASE WHEN i.status::text='paid' AND v.approved_amount<>round(i.total_amount::numeric,2) THEN 'reconcile'
         WHEN v.received_amount>=round(i.total_amount::numeric,2) THEN 'fully_recorded'
         WHEN v.received_amount>0 THEN 'partial' ELSE 'unpaid' END payment_status,
    (i.status::text='final' AND v.received_amount<round(i.total_amount::numeric,2)
      AND (i.sales_order_id IS NULL OR (so.id IS NOT NULL AND so.status::text NOT IN ('cancelled','on_hold')))) can_create_voucher
  FROM public.invoices i
  JOIN public.clients c ON c.id=i.client_id AND c.branch_id=i.branch_id
  JOIN public.branches b ON b.id=i.branch_id
  JOIN public.companies co ON co.id=b.company_id
  LEFT JOIN public.v3_sales_orders so ON so.id=i.sales_order_id AND so.branch_id=i.branch_id AND so.client_id=i.client_id
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(payment_amount),0) received_amount,
      coalesce(sum(payment_amount) FILTER(WHERE status='approved'),0) approved_amount,
      coalesce(sum(payment_amount) FILTER(WHERE status='pending_approval'),0) pending_approval_amount
    FROM public.sales_vouchers WHERE invoice_id=i.id AND branch_id=i.branch_id AND company_id=b.company_id
      AND client_id=i.client_id AND status IN ('approved','pending_approval')
  ) v
  WHERE b.status::text='ACTIVE' AND co.status::text='ACTIVE' AND c.client_type::text='CUSTOMER'
    AND i.status::text IN ('final','paid') AND i.total_amount>0
    AND coalesce(to_jsonb(i)->>'workflow_state','completed') IN ('completed','approved')
    AND (:company_id IS NULL OR b.company_id=:company_id)
    AND (:branch_id IS NULL OR i.branch_id=:branch_id)`;

async function invoice(key,s,tx) {
  if(tx) await sql(`SELECT i.id FROM public.invoices i JOIN public.branches b ON b.id=i.branch_id
    WHERE i.id=:key AND (:branch_id IS NULL OR i.branch_id=:branch_id)
      AND (:company_id IS NULL OR b.company_id=:company_id) FOR UPDATE OF i`,{...s.params,key},tx);
  const [record]=await sql(base+" AND i.id=:key",{...s.params,key},tx);
  ensure(record,"Approved sales invoice not found",404);
  return record;
}
exports.salesFinanceDashboard=api(async(req,res,s)=>{
  const q=req.query,pg=page(q),tab=q.tab||"all",search=str(q.search,"Search",100);
  ensure(["all","received","pending","settled"].includes(tab),"Invalid tab");
  const [row]=await sql(`WITH src AS (${base}), filtered AS (
    SELECT * FROM src WHERE (:search IS NULL OR invoice_no ILIKE :search OR customer_name ILIKE :search
      OR store_name ILIKE :search OR store_code ILIKE :search OR client_code ILIKE :search)
    AND (:from IS NULL OR invoice_date>=:from) AND (:to IS NULL OR invoice_date<=:to)
    AND (:client IS NULL OR client_id=:client)
  ), chosen AS (
    SELECT * FROM filtered WHERE :tab = 'all' OR (:tab = 'received' AND received_amount>0)
    OR (:tab = 'pending' AND due_amount>0) OR (:tab = 'settled' AND approved_amount>=invoice_amount)
  ), items AS (
    SELECT * FROM chosen ORDER BY invoice_date DESC,invoice_id DESC LIMIT :limit OFFSET :offset
  ) SELECT count(*)::int total_invoices,coalesce(sum(invoice_amount),0) total_invoice_amount,
    coalesce(sum(received_amount),0) total_received,coalesce(sum(due_amount),0) total_pending,
    coalesce(sum(approved_amount),0) total_approved,coalesce(sum(pending_approval_amount),0) pending_approval_amount,
    count(*) FILTER(WHERE requires_reconciliation)::int reconciliation_count,
    (SELECT count(*)::int FROM chosen) n,
    (SELECT coalesce(json_agg(items ORDER BY invoice_date DESC,invoice_id DESC),'[]'::json) FROM items) records
    FROM filtered`,{...s.params,...pg,...range(q),tab,client:q.client_id?id(q.client_id):null,search:search?"%"+search+"%":null});
  const {records,n,...summary}=row;
  res.json({success:true,summary,pagination:pagination(pg,n),data:records});
});
exports.getBankList=api(async(req,res,s)=>{
  ensure(s.params.branch_id,"Select branch_id");
  ok(res,await banks(s.params.branch_id,s.params.company_id));
});
const snapshot=i=>({
  company:{id:i.company_id,name:i.company_name,address:i.company_address,gstin:i.company_gstin,cin:i.company_cin},
  store:{id:i.branch_id,name:i.store_name,code:i.store_code},
  customer:{id:i.client_id,name:i.customer_name,code:i.client_code,address:i.customer_address,gstin:i.customer_gstin},
  order_no:i.so_number
});
exports.getVoucherForm=api(async(req,res,s)=>{
  const i=await invoice(id(req.params.invoiceId),s);
  ok(res,{...i,...snapshot(i),voucher_type:"incoming",voucher_no:null,voucher_date:todayIST(),
    pending_amount:i.due_amount,payment_amount:i.due_amount,payment_modes:modes,banks:await banks(i.branch_id,i.company_id)});
});

function clean(row) {
  const v=row.toJSON();
  delete v.request_hash;
  return {...v,customer_name:v.print_snapshot.customer?.name,store_name:v.print_snapshot.store?.name,can_download_pdf:v.status==="approved"};
}
exports.createSalesVoucher=api(async(req,res,s)=>{
  const key=id(req.params.invoiceId), fields=input(req.body||{},key);
  const result=await sequelize.transaction(async transaction=>{
    const i=await invoice(key,s,transaction);
    const old=await Voucher.findOne({where:{branch_id:i.branch_id,request_id:fields.request_id},transaction});
    if(old) {
      ensure(old.request_hash===fields.request_hash&&old.company_id===i.company_id,"Request ID already used with different details",409);
      return {voucher:clean(old),i,replayed:true};
    }
    ensure(i.can_create_voucher,"Invoice fully recorded or unavailable",409);
    ensure(fields.voucher_date>=i.invoice_date,"Voucher date cannot be before invoice date");
    ensure(money(fields.payment_amount)<=money(i.due_amount,true),"Payment exceeds pending amount",409);
    let bank=null;
    if(fields.bank_account_id) {
      [bank]=await banks(i.branch_id,i.company_id,fields.bank_account_id,transaction);
      ensure(bank,"Bank account not found in this store",404);
      fields.bank_name=bank.bank_name;
      fields.account_last4=bank.account_number.slice(-4);
      fields.ifsc_code=bank.ifsc_code;
    } else if(fields.bank_name) {
      bank={bank_name:fields.bank_name,ifsc_code:fields.ifsc_code,account_number:"XXXX"+fields.account_last4};
    }
    const [serial]=await sql("SELECT nextval(pg_get_serial_sequence('public.sales_vouchers','id'))::integer AS id",{},transaction);
    const voucher_no=["REC",fields.voucher_date.slice(0,4),i.branch_id,String(serial.id).padStart(6,"0")].join("-");
    const v=await Voucher.create({...fields,id:serial.id,voucher_no,company_id:i.company_id,
      branch_id:i.branch_id,client_id:i.client_id,sales_order_id:i.sales_order_id,
      invoice_no:i.invoice_no,invoice_date:i.invoice_date,invoice_amount:i.invoice_amount,
      created_by:s.user,print_snapshot:{...snapshot(i),bank}},{transaction});
    return {voucher:clean(v),i:await invoice(key,s,transaction),replayed:false};
  });
  const {voucher,i,replayed}=result;
  ok(res,{voucher,replayed,invoice_amount:i.invoice_amount,received_amount:i.received_amount,
    pending_amount:i.due_amount,payment_status:i.payment_status,can_create_voucher:i.can_create_voucher},replayed?200:201);
});
exports.getSalesVouchers=api(async(req,res,s)=>{
  const q=req.query,pg=page(q),where={...s.where},dates=range(q);
  if(req.params.invoiceId) where.invoice_id=id(req.params.invoiceId);
  if(q.client_id) where.client_id=id(q.client_id);
  if(q.status) {
    ensure(["pending_approval","approved","rejected"].includes(q.status),"Invalid status");
    where.status=q.status;
  }
  if(q.payment_mode) {
    ensure(modes.includes(q.payment_mode),"Invalid mode");
    where.payment_mode=q.payment_mode;
  }
  if(q.search) {
    const pattern="%"+str(q.search,"Search",100)+"%";
    where[Op.or]=["voucher_no","invoice_no","bank_name"].map(k=>({[k]:{[Op.iLike]:pattern}}));
  }
  if(dates.from||dates.to) {
    where.voucher_date={};
    if(dates.from) where.voucher_date[Op.gte]=dates.from;
    if(dates.to) where.voucher_date[Op.lte]=dates.to;
  }
  const {count,rows}=await Voucher.findAndCountAll({where,limit:pg.limit,offset:pg.offset,order:[["voucher_date","DESC"],["id","DESC"]]});
  res.json({success:true,pagination:pagination(pg,count),data:rows.map(clean)});
});
async function find(key,s,transaction) {
  const row=await Voucher.findOne({where:{id:id(key),...s.where},transaction,lock:!!transaction});
  ensure(row,"Voucher not found",404);
  return row;
}
exports.getSalesVoucherById=api(async(req,res,s)=>ok(res,clean(await find(req.params.id,s))));
function review(approve) {
  return api(async(req,res,s)=>{
    ensure(s.admin,"Super admin only",403);
    const reason=approve?null:str(req.body?.reason,"Rejection reason",1000,true);
    const row=await sequelize.transaction(async transaction=>{
      const v=await find(req.params.id,s,transaction);
      ensure(v.status==="pending_approval","Voucher already reviewed",409);
      if(approve) {
        const i=await invoice(v.invoice_id,s,transaction);
        ensure(i.client_id===v.client_id && i.branch_id===v.branch_id && i.company_id===v.company_id &&
          i.invoice_no===v.invoice_no && i.invoice_date===v.invoice_date && i.sales_order_id===v.sales_order_id &&
          !i.requires_reconciliation && money(i.invoice_amount)===money(v.invoice_amount) &&
          money(i.received_amount,true)<=money(i.invoice_amount),"Invoice changed, review receipt",409);
        if(v.bank_account_id) {
          const [bank]=await banks(v.branch_id,v.company_id,v.bank_account_id,transaction);
          ensure(bank && bank.bank_name===v.bank_name && bank.account_number.slice(-4)===v.account_last4 &&
            bank.ifsc_code===v.ifsc_code,"Bank changed, review receipt",409);
        }
      }
      return v.update(approve?{status:"approved",approved_by:s.user,approved_at:new Date()}:
        {status:"rejected",rejected_by:s.user,rejected_at:new Date(),rejection_reason:reason},{transaction});
    });
    ok(res,clean(row));
  });
}
exports.approveSalesVoucher=review(true);
exports.rejectSalesVoucher=review(false);
exports.salesVoucherPDF=api(async(req,res,s)=>{
  const v=await find(req.params.id,s);
  ensure(v.status==="approved","Voucher PDF available after approval",409);
  pdf(clean(v),res,req.query.download==="1");
});
