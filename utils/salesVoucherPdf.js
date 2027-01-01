"use strict";
const PDF=require("pdfkit");
const fs=require("node:fs"),path=require("node:path");
const {words,money,rupees}=require("./salesVoucher");
const fmt=n=>{const [a,b]=rupees(money(n,"amount",true)).split(".");return BigInt(a).toLocaleString("en-IN")+"."+b};
const date=x=>x?String(x).slice(0,10).split("-").reverse().join("/"):"";
module.exports=function voucherPdf(source,res,download){
 const v={...source,type:"receipt",amount:source.payment_amount,unallocated_amount:"0.00",order_no:source.print_snapshot.order_no,print_snapshot:{...source.print_snapshot,party:source.print_snapshot.customer},allocations:[{document_no:source.invoice_no,document_date:source.invoice_date,document_amount:source.invoice_amount,amount:source.payment_amount}]};
 const p=new PDF({size:"A4",margin:0,bufferPages:true,info:{Title:v.voucher_no}});
 const {company:c={},party:a={},store:s={}}=v.print_snapshot||{};
 const incoming=v.type==="receipt";
 const title=(incoming?"Incoming":"Outgoing")+" Payment Voucher";
 const logoDir=path.join(__dirname,"logos");
 const logo=path.join(logoDir,Number(v.company_id)+".png");
 const image=fs.existsSync(logo)?logo:/^merxenta global private limited$/i.test(String(c.name).trim())?path.join(logoDir,"merxenta.png"):null;
 const L=26,W=543, end=796;
 let y=34;
 const font=(bold,size)=>p.font(bold?"Helvetica-Bold":"Helvetica").fontSize(size);
 // Widths follow the uploaded workbook's B:G grid (738 units).
 function row(cells,min=20,fill=false,measure=false){
  let x=L,h=min;
  const items=cells.map(([units,txt,bold=false,align="left",size=8.4])=>{
   const w=units*W/738, text=String(txt??"");
   const height=font(bold,size).heightOfString(text,{width:w-7,align});
   h=Math.max(h,height+8);
   const item={x,w,text,bold,align,size,height};x+=w;return item;
  });
  if(measure)return h;
  if(fill)p.rect(L,y,W,h).fill("#efefef");
  for(const item of items){
   const {x,w,text,bold,align,size,height}=item;
   p.lineWidth(.55).rect(x,y,w,h).stroke("#111111");
   if(text)font(bold,size).fillColor("black").text(text,x+3.5,y+(h-height)/2+1,{width:w-7,align});
  }
  y+=h;
 }
 const section=t=>row([[738,t,true,"center",9]],20);
 function header(){
  const top=y;
  const address="Registered Office: "+(c.address||"");
  const h=Math.max(55, font(true,10).heightOfString(c.name||"",{width:371})+font(false,8.4).heightOfString(address,{width:371})+18);
  const left=215*W/738;
  p.lineWidth(.6).rect(L,y,left,h+38).stroke();
  if(image&&fs.existsSync(image))p.image(image,L+28,y+6,{fit:[left-56,h+26],align:"center",valign:"center"});
  p.rect(L+left,y,W-left,h).stroke();
  font(true,10).text(c.name||"",L+left+6,y+9,{width:W-left-12,align:"center"});
  font(false,8.4).text(address,L+left+6,p.y+5,{width:W-left-12,align:"center"});
  y+=h;
  for(const [key,value] of [["CIN No.",c.cin],["GSTIN",c.gstin]]){
   p.rect(L+left,y,82,19).stroke().rect(L+left+82,y,W-left-82,19).stroke();
   font(true,8.3).text(key,L+left+4,y+6);font(false,8.3).text(value||"",L+left+86,y+6,{width:W-left-92});y+=19;
  }
  section(title);
  row([[114,"Voucher No.",true],[214,v.voucher_no],[139,"Date",true,"right"],[271,date(v.voucher_date)]]);
  row([[114,incoming?"Received From":"Payment Made To",true],[624,a.name]]);
  row([[114,"Address",true],[624,a.address]]);
  row([[114,"GSTIN",true],[624,a.gstin]]);
  row([[114,incoming?"Customer Code":"Vendor Code",true],[214,a.code],[139,"Store / Order",true],[271,[s.name,v.order_no].filter(Boolean).join(" / ")]]);
  row([[114,"Payment Amount",true],[624,fmt(v.amount),true]]);
  if(y>end-200)throw new Error("Voucher master data exceeds page capacity");
 }
 function columns(){
  section("Details");
  row([[70,"S.No"],[175,"Invoice No"],[119,"Invoice Date"],[185,"Invoice Amount"],[189,"Payment Amount"]].map(([w,t])=>[w,t,true,"center"]),22,true);
 }
 function next(){p.addPage();y=34;section(title+"   /   "+v.voucher_no+"   /   Continued");}
 header();columns();
 const items=[...v.allocations];
 if(money(v.unallocated_amount,"advance",true)>0n)items.push({document_no:"Unallocated advance",amount:v.unallocated_amount});
 items.forEach((d,i)=>{
  const cells=[[70,i+1,false,"center"],[175,d.document_no],[119,date(d.document_date),false,"center"],[185,d.document_amount?fmt(d.document_amount):"",false,"right"],[189,fmt(d.amount),false,"right"]];
  if(y+row(cells,21,false,true)+23>end){next();columns();}
  row(cells,21);
 });
 row([[549,"Total",true,"right"],[189,fmt(v.amount),true,"right"]],22);
 const {bank,sender}=v.print_snapshot;
 const details=[
  [[[114,"Amount in Words",true],[624,words(v.amount)]],23],
  [[[738,"Payment Details",true,"center",9]],21],
  [[[114,incoming?"Received via":"Paid via",true],[624,[{bank_transfer:"Bank transfer",cash:"Cash",upi:"UPI",card:"Card",cheque:"Cheque",other:"Other"}[v.payment_mode],v.bank_name].filter(Boolean).join(" / ")]],21],
  ...(bank?[
   [[[114,incoming?"Credited To":"Debited From",true],[214,bank.account_holder_name],[139,"IFSC",true],[271,bank.ifsc_code]],21]
  ]:[]),
  ...(incoming&&sender?[
   [[[114,"Sender Bank",true],[214,sender.bank_name],[139,"Sender A/c",true],[271,sender.account_last4?"XXXX "+sender.account_last4:""]],21]
  ]:[]),
  [[[114,"Cheque No.",true],[214,v.cheque_no],[139,"Bank Account No.",true],[271,v.account_last4?"XXXX "+v.account_last4:""]],21],
  [[[114,"Cheque Date",true],[214,date(v.cheque_date)],[139,"Reference No.",true],[271,v.transaction_reference]],21],
  [[[114,"Narration",true],[624,v.narration]],39]
 ];
 if(y+details.reduce((n,[cells,h])=>n+row(cells,h,false,true),0)+122>end)next();
 for(const [cells,h] of details)row(cells,h);
 if(y+122>end)next();
 row([[215,""],[252,""],[271,""]],50);
 row([[215,"Prepared By",true,"center"],[252,"Checked By",true,"center"],[271,"Authorised Signatory",true,"center"]],20);
 row([[114,"Receiver's Signature",true,"left",8],[624,""]],51);
 const count=p.bufferedPageRange().count;
 for(let i=0;i<count;i++){
  p.switchToPage(i);font(false,8).fillColor("#555").text([v.sample?"SAMPLE ONLY":"",v.voucher_no,"Page "+(i+1)+" of "+count].filter(Boolean).join("   |   "),L,810,{width:W,align:"center"});
 }
 res.setHeader("Content-Type","application/pdf");
 res.setHeader("Content-Disposition",(download?"attachment":"inline")+'; filename="'+v.voucher_no.replace(/[^A-Za-z0-9-]/g,"")+'.pdf"');
 p.on("error",e=>res.destroy(e));p.pipe(res);p.end();
};
