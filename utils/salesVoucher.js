"use strict";
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const ensure = (ok, message, status = 400) => { if (!ok) fail(message, status); };
const id = (v, label = "ID") => {
  ensure((typeof v === "number" || typeof v === "string") && /^[1-9]\d*$/.test(String(v)) && Number(v) <= 2147483647, "Invalid " + label);
  return Number(v);
};
function money(v, label = "amount", allowZero = false) {
  // Convert rupees to exact integer paise. Never use binary floating-point arithmetic for totals.
  ensure((typeof v === "number" || typeof v === "string") && /^\d{1,12}(\.\d{1,2})?$/.test(String(v)), "Invalid " + label + " (max 2 decimal places)");
  const [whole, fraction = ""] = String(v).split(".");
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  ensure(allowZero || cents > 0n, label + " must be greater than zero");
  return cents;
}
function rupees(cents) {
  cents = BigInt(cents);
  const sign = cents < 0n ? "-" : "";
  const abs = cents < 0n ? -cents : cents;
  return sign + abs / 100n + "." + String(abs % 100n).padStart(2, "0");
}
function str(v, name, max = 200, required = false) {
  if (v === undefined || v === null || v === "") { ensure(!required, name + " is required"); return null; }
  ensure(typeof v === "string" && v.trim() && v.length <= max && !/[\x00-\x1f]/.test(v), "Invalid " + name);
  return v.trim();
}
function date(v, name = "date") {
  ensure(typeof v === "string" && /^\d{4}-\d\d-\d\d$/.test(v) && !v.startsWith("0000") && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v, "Invalid " + name + " (YYYY-MM-DD)");
  return v;
}
function todayIST() {
  return new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
}
function words(n) {
  const small = ["Zero","One","Two","Three","Four","Five","Six","Seven","Eight","Nine","Ten","Eleven","Twelve","Thirteen","Fourteen","Fifteen","Sixteen","Seventeen","Eighteen","Nineteen"];
  const tens = ["","","Twenty","Thirty","Forty","Fifty","Sixty","Seventy","Eighty","Ninety"];
  const w = (n) => {
    if (n < 20n) return small[Number(n)];
    if (n < 100n) return tens[Number(n / 10n)] + (n%10n ? " "+w(n%10n) : "");
    if (n < 1000n) return w(n/100n)+" Hundred"+(n%100n?" "+w(n%100n):"");
    for (const [unit,name] of [[10000000n,"Crore"],[100000n,"Lakh"],[1000n,"Thousand"]]) {
      if(n >= unit) return w(n/unit)+" "+name+(n%unit?" "+w(n%unit):"");
    }
  };
  const p = money(n,"amount",true);
  return "Rupees "+w(p/100n)+(p%100n?" and "+w(p%100n)+" Paise":"")+" Only";
}

const { QueryTypes } = require("sequelize");
const sequelize = require("../config/sqlcon");
const crypto = require("node:crypto");
function sql(query,replacements={},transaction) {
  return sequelize.query(query,{replacements,transaction,type:QueryTypes.SELECT});
}
function scope(req) {
  const u=req.user;
  ensure(u?.id,"Please login again",401);
  const admin=u.role==="super_admin";
  ensure(u.is_active && (admin || (u.role==="employee" && u.permissions?.sales===true && u.company_id && u.branch_id)), "Sales finance access denied",403);
  const where={};
  for(const field of ["company_id","branch_id"]) {
    const value=req.query[field]==null?null:id(req.query[field]);
    if(!admin) ensure(!value || value===id(u[field]),"Store access denied",403);
    if(!admin || value) where[field]=admin?value:id(u[field]);
  }
  return {admin,user:id(u.id),where,params:{company_id:null,branch_id:null,...where}};
}

async function banks(branch,company,key=null,tx) {
  return sql(`
    SELECT a.id,a.bank_name,a.account_holder_name,a.ifsc_code,a.branch_name,a.account_type,
      'XXXX' || right(trim(a.account_number),4) AS account_number
    FROM public.branch_bank_accounts a JOIN public.branches b ON b.id=a.branch_id
    WHERE b.id=:branch AND b.status::text='ACTIVE' AND (:company IS NULL OR b.company_id=:company)
    AND trim(a.account_number) ~ '^[0-9]{5,34}$' AND (:key IS NULL OR a.id=:key)
    ORDER BY a.bank_name,a.id ${tx?'FOR SHARE OF a':''}`,{branch,company,key},tx);
}
const modes=["cash","bank_transfer","upi","cheque","card","other"];
function input(body,invoice_id) {
  const {payment_mode}=body;
  ensure(modes.includes(payment_mode),"Invalid payment mode");
  const voucher_date=date(body.voucher_date??todayIST());
  ensure(voucher_date<=todayIST(),"Future voucher date is not allowed");
  const cheque_no=str(body.cheque_no,"Cheque number",40);
  const cheque_date=body.cheque_date?date(body.cheque_date):null;
  ensure(payment_mode==="cheque" || (!cheque_no&&!cheque_date),"Cheque fields require cheque mode");
  ensure(!cheque_date||cheque_date<=voucher_date,"Invalid cheque date");
  const transaction_reference=str(body.transaction_reference,"Transaction reference",150,
    ["upi","bank_transfer","card"].includes(payment_mode))?.toUpperCase()??null;
  const bank_account_id=body.bank_account_id==null?null:id(body.bank_account_id);
  let bank_name=null,account_last4=null,ifsc_code=null;
  if(payment_mode==="cash"||bank_account_id) {
    ensure(!body.bank_name&&!body.account_number&&!body.ifsc_code,"Omit manual bank fields");
    ensure(payment_mode!=="cash"||!bank_account_id,"Cash cannot have a bank");
  } else {
    bank_name=str(body.bank_name,"Bank name",150,true);
    const account=str(body.account_number,"Account number",34,true);
    ensure(/^\d{5,34}$/.test(account),"Invalid account number");
    account_last4=account.slice(-4);
    ifsc_code=str(body.ifsc_code,"IFSC",20);
  }
  const fields={invoice_id,voucher_date,payment_mode,bank_account_id,bank_name,account_last4,ifsc_code,
    cheque_no,cheque_date,transaction_reference,payment_amount:rupees(money(body.payment_amount)),
    request_id:str(body.request_id,"Request ID",100,true),narration:str(body.narration,"Narration",1000,true)};
  fields.request_hash=crypto.createHash("sha256").update(JSON.stringify([fields,body.account_number??null])).digest("hex");
  return fields;
}
module.exports={sql,scope,banks,modes,input,ensure,id,str,date,money,rupees,words,todayIST};
