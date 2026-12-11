/**
 * eLabel QuickScan (UAT module). Paste into SAME deployed Apps Script project as staff OTP.
 * Integration required: implement qsVerifiedStaff_(otpSession) against existing verified OTP session.
 * Never infer an officer's identity from an email, device ID, QR or frontend parameter alone.
 *
 * Spreadsheet tabs created by qsSetup_(): QS_UNITS, QS_DEVICES, QS_HANDOVERS
 * All tokens are random; only SHA-256 hashes are stored in Sheets.
 */
const QS = Object.freeze({ UNIT:'QS_UNITS', DEVICE:'QS_DEVICES', LOG:'QS_HANDOVERS', DAYS:14 });
const QS_HEADERS = Object.freeze({
  QS_UNITS:['unit_id','application_id','bundle_id','qr_hash','holder','pending_to','handover_status','updated_at','created_by'],
  QS_DEVICES:['device_id','email','label','session_hash','expires_at','revoked_at','created_at','last_used_at'],
  QS_HANDOVERS:['event_id','unit_id','from_email','to_email','action','actor_email','at','note']
});
function qsNow_(){return new Date().toISOString();}
function qsId_(){return Utilities.getUuid();}
function qsHash_(value){
  const bytes=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,String(value),Utilities.Charset.UTF_8);
  return bytes.map(b=>('0'+(b&255).toString(16)).slice(-2)).join('');
}
function qsToken_(){return qsId_().replace(/-/g,'')+qsId_().replace(/-/g,'');}
function qsBook_(){
  const id=PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if(!id)throw Error('SPREADSHEET_ID belum ditetapkan');
  return SpreadsheetApp.openById(id);
}
function qsSetup_(){
  const ss=qsBook_();
  Object.keys(QS_HEADERS).forEach(name=>{
    const sheet=ss.getSheetByName(name)||ss.insertSheet(name);
    if(sheet.getLastRow()===0)sheet.appendRow(QS_HEADERS[name]);
  });
  return 'QuickScan tables ready';
}
function qsRows_(name){
  const s=qsBook_().getSheetByName(name);
  if(!s)throw Error('QuickScan belum disediakan: '+name);
  const v=s.getDataRange().getValues(), headers=v[0].map(String);
  return v.slice(1).filter(x=>x.some(v=>v!=='' )).map((r,i)=>({
    row:i+2, data:Object.fromEntries(headers.map((k,j)=>[k,String(r[j]??'')]))
  }));
}
function qsAdd_(name,obj){
  const s=qsBook_().getSheetByName(name);
  s.appendRow(QS_HEADERS[name].map(k=>obj[k]??''));
}
function qsUpdate_(name,row,changes){
  const s=qsBook_().getSheetByName(name),headers=QS_HEADERS[name];
  Object.keys(changes).forEach(key=>{
    const col=headers.indexOf(key)+1;
    if(!col)throw Error('Kolum tidak sah: '+key);
    s.getRange(row,col).setValue(changes[key]);
  });
}
function qsEmail_(email){
  const e=String(email||'').trim().toLowerCase();
  if(!/^[a-z0-9._%+-]+@moh\.gov\.my$/.test(e))throw Error('Emel pegawai MOH tidak sah');
  return e;
}
function qsOfficer_(email){
  const e=qsEmail_(email),ss=qsBook_(),s=ss.getSheetByName('USERS');
  if(!s)throw Error('Tab USERS tiada');
  const values=s.getDataRange().getValues();
  const keys=values.shift().map(x=>String(x).trim().toLowerCase());
  const emIdx=keys.indexOf('email'),acIdx=keys.indexOf('active');
  if(emIdx<0||acIdx<0)throw Error('Kolum USERS email/active tiada');
  const row=values.find(x=>String(x[emIdx]).trim().toLowerCase()===e);
  if(!row||!['true','yes','1','aktif'].includes(String(row[acIdx]).trim().toLowerCase()))throw Error('Pegawai tiada dalam senarai aktif');
  return e;
}
/**
 * SECURITY INTEGRATION POINT — connect to existing server-verified staff OTP session.
 * Must return the verified email, not a client-supplied email. DO NOT replace with passthrough.
 */
function qsVerifiedStaff_(otpSession){throw Error('Sambungkan pengesahan OTP pegawai sedia ada sebelum UAT QuickScan');}
function qsRegisterPhone(otpSession,deviceLabel){
  const email=qsOfficer_(qsVerifiedStaff_(otpSession));
  const token=qsToken_(),id=qsId_(),at=qsNow_();
  const expiry=new Date(Date.now()+QS.DAYS*86400000).toISOString();
  qsAdd_(QS.DEVICE,{device_id:id,email,label:String(deviceLabel||'Telefon pegawai').slice(0,80),session_hash:qsHash_(token),expires_at:expiry,revoked_at:'',created_at:at,last_used_at:at});
  return {deviceId:id,deviceSession:token,officerEmail:email,expiresAt:expiry};
}
function qsSession_(token){
  if(!token||String(token).length<32)throw Error('Telefon perlu didaftarkan');
  const hash=qsHash_(token);
  const match=qsRows_(QS.DEVICE).find(r=>r.data.session_hash===hash);
  if(!match||match.data.revoked_at||Date.parse(match.data.expires_at)<=Date.now())throw Error('Sesi peranti tamat atau dibatalkan. Sila sahkan OTP semula.');
  const email=qsOfficer_(match.data.email);
  qsUpdate_(QS.DEVICE,match.row,{last_used_at:qsNow_()});
  return {email,deviceId:match.data.device_id};
}
function qsRevokePhone(otpSession,deviceId){
  const email=qsOfficer_(qsVerifiedStaff_(otpSession));
  const d=qsRows_(QS.DEVICE).find(r=>r.data.device_id===deviceId&&r.data.email===email);
  if(!d)throw Error('Peranti tidak dijumpai');
  qsUpdate_(QS.DEVICE,d.row,{revoked_at:qsNow_()});
  return {ok:true};
}
/** Call only after current OTP identity is checked, during original case/bundle creation. */
function qsCreatePhysicalUnit(otpSession,applicationId,bundleId,initialHolder){
  const actor=qsOfficer_(qsVerifiedStaff_(otpSession)),holder=qsOfficer_(initialHolder);
  const unitId=qsId_(),qr=qsToken_(),now=qsNow_();
  qsAdd_(QS.UNIT,{unit_id:unitId,application_id:String(applicationId).slice(0,80),bundle_id:String(bundleId||'').slice(0,80),qr_hash:qsHash_(qr),holder,pending_to:'',handover_status:'HELD',updated_at:now,created_by:actor});
  qsAdd_(QS.LOG,{event_id:qsId_(),unit_id:unitId,from_email:'',to_email:holder,action:'CREATED',actor_email:actor,at:now,note:''});
  // QR must contain only the opaque QR token URL; never embed company/product details.
  return {unitId,qrToken:qr};
}
function qsUnit_(qrToken){
  if(!qrToken||String(qrToken).length<32)throw Error('QR tidak sah');
  const row=qsRows_(QS.UNIT).find(r=>r.data.qr_hash===qsHash_(qrToken));
  if(!row)throw Error('QR tidak dikenal pasti');
  return row;
}
function qsScan(deviceSession,qrToken){
  const u=qsSession_(deviceSession),row=qsUnit_(qrToken),d=row.data;
  const isHolder=d.holder===u.email,isRecipient=d.pending_to===u.email;
  return {unitId:d.unit_id,applicationId:d.application_id,bundleId:d.bundle_id,
    holder:d.holder,pendingTo:d.pending_to,status:d.handover_status,
    officer:u.email,canOffer:isHolder&&!d.pending_to,canAccept:isRecipient&&d.handover_status==='PENDING'};
}
function qsOffer(deviceSession,qrToken,recipientEmail){
  return qsLocked_(()=>{
    const actor=qsSession_(deviceSession),row=qsUnit_(qrToken),d=row.data,to=qsOfficer_(recipientEmail);
    if(d.holder!==actor.email)throw Error('Hanya pemegang fail boleh menyerahkan');
    if(d.pending_to)throw Error('Serahan masih menunggu penerimaan');
    if(actor.email===to)throw Error('Tidak boleh serah kepada diri sendiri');
    qsUpdate_(QS.UNIT,row.row,{pending_to:to,handover_status:'PENDING',updated_at:qsNow_()});
    qsAdd_(QS.LOG,{event_id:qsId_(),unit_id:d.unit_id,from_email:actor.email,to_email:to,action:'OFFERED',actor_email:actor.email,at:qsNow_(),note:''});
    return {ok:true,status:'PENDING',recipient:to};
  });
}
function qsAccept(deviceSession,qrToken){
  return qsLocked_(()=>{
    const actor=qsSession_(deviceSession),row=qsUnit_(qrToken),d=row.data;
    if(d.handover_status!=='PENDING'||d.pending_to!==actor.email)throw Error('Tiada serahan yang dibenarkan untuk pegawai ini');
    qsUpdate_(QS.UNIT,row.row,{holder:actor.email,pending_to:'',handover_status:'HELD',updated_at:qsNow_()});
    qsAdd_(QS.LOG,{event_id:qsId_(),unit_id:d.unit_id,from_email:d.holder,to_email:actor.email,action:'ACCEPTED',actor_email:actor.email,at:qsNow_(),note:''});
    return {ok:true,status:'HELD',holder:actor.email};
  });
}
function qsCancelOffer(deviceSession,qrToken){
  return qsLocked_(()=>{
    const actor=qsSession_(deviceSession),row=qsUnit_(qrToken),d=row.data;
    if(d.holder!==actor.email||!d.pending_to)throw Error('Tiada serahan untuk dibatalkan');
    qsUpdate_(QS.UNIT,row.row,{pending_to:'',handover_status:'HELD',updated_at:qsNow_()});
    qsAdd_(QS.LOG,{event_id:qsId_(),unit_id:d.unit_id,from_email:d.holder,to_email:d.pending_to,action:'CANCELLED',actor_email:actor.email,at:qsNow_(),note:''});
    return {ok:true};
  });
}
function qsHistory(deviceSession,qrToken){
  const actor=qsSession_(deviceSession),unit=qsUnit_(qrToken).data;
  const involved=actor.email===unit.holder||actor.email===unit.pending_to||
    qsRows_(QS.LOG).some(x=>x.data.unit_id===unit.unit_id&&(x.data.actor_email===actor.email||x.data.to_email===actor.email));
  if(!involved)throw Error('Tiada kebenaran melihat sejarah fail');
  return qsRows_(QS.LOG).filter(x=>x.data.unit_id===unit.unit_id).map(x=>x.data);
}
function qsLocked_(fn){
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(15000))throw Error('Sistem sibuk, cuba lagi');
  try{return fn();}finally{lock.releaseLock();}
}
