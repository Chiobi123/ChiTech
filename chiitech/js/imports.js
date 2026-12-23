/* ChiiTech existing-business import pipeline.
   UI first stages + analyses the file; only an explicit Import action writes
   normalized records into the company's existing Supabase tables. */
let importDraft = null;

function importEsc(v){ return escapeHtml(String(v ?? '')); }
function importNorm(s){ return String(s||'').trim().toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,''); }
function importNum(v){
  if(v===null || v===undefined || v==='') return null;
  const n=Number(String(v).replace(/[₦,$, ]/g,''));
  return Number.isFinite(n)?n:null;
}
function importDate(v){
  if(!v) return null;
  const d=new Date(v);
  return Number.isNaN(d.getTime())?null:d.toISOString();
}

const IMPORT_ALIASES = {
  sales:{
    date:['date','time','sale_date','sold_at','transaction_date','created_at'],
    invoice_no:['invoice','invoice_no','invoice_number','receipt','receipt_no'],
    product:['product','product_name','item','item_name'],
    qty:['qty','quantity','units','units_sold'],
    price:['price','unit_price','selling_price','sale_price'],
    subtotal:['subtotal','sub_total'], discount:['discount'], vat:['vat','tax'], total:['total','amount','sale_amount','revenue'],
    cost:['cost','cost_price','total_cost'], customer_name:['customer','customer_name','client'], payment:['payment','payment_method','method']
  },
  expenses:{
    date:['date','time','expense_date','created_at'], category:['category','expense_category','type'], note:['note','description','details'], amount:['amount','expense','expense_amount','total']
  },
  products:{
    name:['name','product','product_name','item','item_name'], category:['category','type'], cost:['cost','cost_price','unit_cost'], price:['price','selling_price','sale_price'], stock:['stock','quantity','qty','stock_qty'], reorder:['reorder','reorder_level','minimum_stock']
  },
  customers:{
    name:['name','customer','customer_name','client'], phone:['phone','mobile','telephone'], total_spent:['total_spent','spent','lifetime_value','sales'], balance_due:['balance','balance_due','debt','amount_due'], last_purchase:['last_purchase','last_sale','last_visit'], visits:['visits','orders','purchases']
  }
};

function guessMapping(headers,type){
  const normalized=headers.map(h=>({raw:h,n:importNorm(h)}));
  const map={};
  Object.entries(IMPORT_ALIASES[type]).forEach(([field,aliases])=>{
    const hit=normalized.find(h=>aliases.includes(h.n));
    if(hit) map[field]=hit.raw;
  });
  return map;
}

function parseDelimited(text){
  const first = (text.split(/\r?\n/).find(l=>l.trim()!=='')||'');
  const delim = (first.match(/\t/g)||[]).length >= (first.match(/;/g)||[]).length && (first.match(/\t/g)||[]).length > 0 ? '\t'
    : (first.match(/;/g)||[]).length > (first.match(/,/g)||[]).length ? ';' : ',';
  const rows=[]; let row=[], cell='', quoted=false;
  const pushCell=()=>{row.push(cell);cell='';};
  for(let i=0;i<text.length;i++){
    const c=text[i], n=text[i+1];
    if(c==='"'){
      if(quoted && n==='"'){cell+='"';i++;}
      else quoted=!quoted;
    } else if(c===delim && !quoted){ pushCell(); }
    else if((c==='\n' || c==='\r') && !quoted){
      if(c==='\r' && n==='\n') i++;
      pushCell(); if(row.some(x=>String(x).trim()!=='')){rows.push(row);} row=[];
    } else cell+=c;
  }
  if(cell!=='' || row.length){pushCell();if(row.some(x=>String(x).trim()!==''))rows.push(row);}
  if(!rows.length) return [];
  const headers=rows[0].map(x=>String(x).trim()||'Column');
  return rows.slice(1).map(r=>Object.fromEntries(headers.map((h,i)=>[h,r[i]??''])));
}

async function readImportFile(file){
  const ext=file.name.toLowerCase().split('.').pop();
  if(ext==='csv' || ext==='txt' || ext==='tsv') return {type:'csv',rows:parseDelimited(await file.text())};
  if(ext==='json'){
    const raw=JSON.parse(await file.text());
    const rows=Array.isArray(raw)?raw:(Array.isArray(raw.records)?raw.records:(Array.isArray(raw.data)?raw.data:[]));
    if(!rows.length) throw new Error('JSON must contain an array of records (or a records/data array).');
    return {type:'json',rows};
  }
  if(ext==='xlsx' || ext==='xls'){
    if(!window.XLSX){
      await new Promise((resolve,reject)=>{
        const sc=document.createElement('script'); sc.src='https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
        sc.onload=resolve; sc.onerror=()=>reject(new Error('Excel reader could not load. Use CSV/JSON or allow the SheetJS library to load.')); document.head.appendChild(sc);
      });
    }
    const buf=await file.arrayBuffer(); const wb=XLSX.read(buf,{type:'array'});
    const ws=wb.Sheets[wb.SheetNames[0]]; const rows=XLSX.utils.sheet_to_json(ws,{defval:''});
    return {type:'xlsx',rows};
  }
  throw new Error('That file type cannot be read. Use CSV, TXT, JSON or Excel (.xlsx/.xls). From PowerBI choose Export → Excel first; from Word copy the table into Excel and save; from Notepad save as plain CSV text.');
}

function analyseRows(rows,type,map){
  const fields=Object.keys(IMPORT_ALIASES[type]);
  const missingByField={}; fields.forEach(f=>missingByField[f]=0);
  let missing=0,warnings=0,negative=0,badDates=0;
  const amounts=[];
  rows.forEach(r=>{
    fields.forEach(f=>{ const v=map[f]?r[map[f]]:''; if(v===undefined || String(v).trim()===''){missingByField[f]++;missing++;} });
    if(map.date && r[map.date] && !importDate(r[map.date])){badDates++;warnings++;}
    const amountField=type==='expenses'?'amount':type==='sales'?'total':null;
    if(amountField && map[amountField]){
      const n=importNum(r[map[amountField]]); if(n!==null){amounts.push(n);if(n<0){negative++;warnings++;}}
      else if(String(r[map[amountField]]).trim()!==''){warnings++;}
    }
  });
  const sorted=[...amounts].sort((a,b)=>a-b); const q1=sorted[Math.floor((sorted.length-1)*.25)]||0,q3=sorted[Math.floor((sorted.length-1)*.75)]||0; const iqr=q3-q1;
  const outliers=amounts.filter(x=>iqr>0 && (x<q1-1.5*iqr || x>q3+1.5*iqr)).length;
  warnings += outliers;
  const seen=new Map(); rows.forEach(r=>{const k=JSON.stringify(r);seen.set(k,(seen.get(k)||0)+1);});
  const duplicates=[...seen.values()].reduce((a,n)=>a+(n>1?n-1:0),0); warnings+=duplicates;
  const strengths=[],weaknesses=[],recommendations=[];
  if(rows.length) strengths.push(`${rows.length.toLocaleString()} record${rows.length===1?'':'s'} were successfully read from the file.`);
  const coverage=fields.length ? fields.filter(f=>missingByField[f]<rows.length).length/fields.length : 0;
  if(coverage>=.8) strengths.push('Most expected business fields are present, giving ChiiTech a useful base for analysis.');
  if(duplicates) weaknesses.push(`${duplicates} duplicate row${duplicates===1?'':'s'} detected. Duplicates can distort revenue, expense and customer totals.`);
  if(missing) weaknesses.push(`${missing} missing field value${missing===1?'':'s'} detected. Missing dates, amounts or identifiers reduce audit confidence.`);
  if(badDates) weaknesses.push(`${badDates} date value${badDates===1?'':'s'} could not be interpreted reliably.`);
  if(negative) weaknesses.push(`${negative} negative amount${negative===1?'':'s'} detected. These may be valid refunds/credits, but should be reviewed.`);
  if(outliers) weaknesses.push(`${outliers} unusually large/small amount${outliers===1?'':'s'} detected using an IQR outlier check. This is a review signal, not proof of fraud.`);
  if(coverage<.8) recommendations.push('Improve record structure so future exports consistently include dates, amounts and identifiers.');
  if(duplicates) recommendations.push('Remove or reconcile duplicate rows before relying on totals.');
  if(badDates) recommendations.push('Standardise dates to one format such as YYYY-MM-DD.');
  if(outliers) recommendations.push('Review outlier transactions against receipts, invoices or bank records.');
  if(!recommendations.length) recommendations.push('Keep the same structured export format for future reviews and compare the next period against this baseline.');
  // Business layer (spec 8): totals, averages, breakdowns, best/worst
  // periods and top entities — computed from the same normalized values
  // the commit step will write, so the review matches what lands.
  const business = businessAnalysis(rows, type, map, amounts);
  if(business.summary) strengths.push(business.summary);
  business.recommendations.forEach(r=>recommendations.push(r));
  return {total_rows:rows.length,missing_values:missing,missing_by_field:missingByField,duplicate_rows:duplicates,warnings,bad_dates:badDates,negative_amounts:negative,outliers,strengths,weaknesses,recommendations,business};
}

/** Business analysis over staged rows: totals, averages, per-day highs/lows,
 *  category/payment/customer/product breakdowns and top entities. Pure
 *  deterministic computation — the auditable baseline the optional AI layer
 *  (spec 9) must trace back to. */
function businessAnalysis(rows,type,map,amounts){
  const out = {recommendations:[]};
  const sum = amounts.reduce((a,b)=>a+b,0);
  const avg = amounts.length ? sum/amounts.length : 0;
  const money = n=>'₦'+Number(n||0).toLocaleString(undefined,{maximumFractionDigits:0});
  const top = (m,n=5)=>[...m.entries()].sort((a,b)=>b[1]-a[1]).slice(0,n).map(([k,v])=>({name:k,total:v}));
  if(type==='sales'){
    const byDay=new Map(), byPay=new Map(), byCust=new Map(), byProd=new Map();
    rows.forEach(r=>{
      const t=importNum(map.total?r[map.total]:'');
      const day=map.date&&importDate(r[map.date])?importDate(r[map.date]).slice(0,10):'no-date';
      if(t!==null){ byDay.set(day,(byDay.get(day)||0)+t);
        const p=String(map.payment?r[map.payment]:'').trim()||'unspecified'; byPay.set(p,(byPay.get(p)||0)+t);
        const c=String(map.customer_name?r[map.customer_name]:'').trim(); if(c) byCust.set(c,(byCust.get(c)||0)+t);
        const g=String(map.product?r[map.product]:'').trim(); if(g) byProd.set(g,(byProd.get(g)||0)+t);
      }
    });
    const days=[...byDay.entries()].filter(([d])=>d!=='no-date').sort((a,b)=>b[1]-a[1]);
    out.summary=`Staged sales total ${money(sum)} across ${rows.length} transaction${rows.length===1?'':'s'} (average ${money(avg)}).`;
    out.revenue=sum; out.transactions=rows.length; out.average_value=avg;
    out.by_payment=top(byPay); out.top_customers=top(byCust); out.top_products=top(byProd);
    if(days.length){ out.best_day={date:days[0][0],total:days[0][1]}; out.worst_day={date:days[days.length-1][0],total:days[days.length-1][1]}; }
    if(byCust.size===1) out.recommendations.push('All staged sales come from one customer — concentration risk. Winning a second regular buyer matters more than more volume from this one.');
    if(byPay.has('unspecified')) out.recommendations.push('Some sales lack a payment method — recording it each time makes reconciliation and tax review far easier.');
  } else if(type==='expenses'){
    const byCat=new Map();
    rows.forEach(r=>{ const a=importNum(map.amount?r[map.amount]:''); if(a!==null){ const c=String(map.category?r[map.category]:'').trim()||'Other'; byCat.set(c,(byCat.get(c)||0)+a); } });
    out.summary=`Staged expenses total ${money(sum)} across ${rows.length} record${rows.length===1?'':'s'} (average ${money(avg)}).`;
    out.total=sum; out.by_category=top(byCat,10);
    const lead=out.by_category[0];
    if(lead && sum>0 && lead.total/sum>.5) out.recommendations.push(`"${lead.name}" is over half of staged expenses (${money(lead.total)}) — confirm it repeats deliberately before treating it as normal running cost.`);
  } else if(type==='products'){
    let low=0, val=0;
    rows.forEach(r=>{ const s=Math.round(importNum(map.stock?r[map.stock]:'')??0), re=Math.round(importNum(map.reorder?r[map.reorder]:'')??0), p=importNum(map.price?r[map.price]:'')??0;
      if(s<=re) low++; val+=s*p; });
    out.summary=`${rows.length} product${rows.length===1?'':'s'} staged; stock on hand valued at ${money(val)}; ${low} at or below reorder level.`;
    out.stock_value=val; out.reorder_count=low;
    if(low) out.recommendations.push(`Restock the ${low} product${low===1?'':'s'} at/below reorder level before they stock out.`);
  } else if(type==='customers'){
    const spent=rows.map(r=>importNum(map.total_spent?r[map.total_spent]:'')??0).sort((a,b)=>b-a);
    const top1=spent[0]||0, tot=spent.reduce((a,b)=>a+b,0);
    const inactive=rows.filter(r=>{ const d=map.last_purchase?importDate(r[map.last_purchase]):null; return !d || (Date.now()-new Date(d).getTime())>90*864e5; }).length;
    out.summary=`${rows.length} customer${rows.length===1?'':'s'} staged with combined recorded spend of ${money(tot)}; ${inactive} inactive 90+ days.`;
    out.inactive_90d=inactive;
    if(tot>0 && top1/tot>.5) out.recommendations.push('One customer dominates recorded spend — concentration risk; a win-back push for the inactive list reduces it.');
    if(inactive) out.recommendations.push(`Follow up the ${inactive} customer${inactive===1?'':'s'} inactive 90+ days — even a simple check-in message wins some back.`);
  }
  return out;
}

async function prepareImport(){
  if(!session || session.role!=='company_admin'){toast('Only the company admin can import existing business records.');return;}
  const file=document.getElementById('import-file').files[0];
  const pasted=(document.getElementById('import-paste').value||'').trim();
  const type=document.getElementById('import-type').value;
  if(!file && !pasted){toast('Choose a file or paste table text first.');return;}
  const status=document.getElementById('import-status'); status.textContent='Reading and staging file…';
  try{
    const parsed = file ? await readImportFile(file)
      : {type:'csv',rows:parseDelimited(pasted)};
    let rows=parsed.rows.filter(r=>r && typeof r==='object');
    if(!rows.length) throw new Error('No records were found — the file looks empty, uses an unsupported layout, or the first sheet has no table. Try CSV/Excel export, or paste the table text below.');
    const headers=[...new Set(rows.flatMap(r=>Object.keys(r)))]; const mapping=guessMapping(headers,type);
    const mappedCount=Object.keys(mapping).length, expectedCount=Object.keys(IMPORT_ALIASES[type]).length;
    const ignored=headers.filter(h=>!Object.values(mapping).includes(h));
    status.textContent=`Read ${rows.length} record${rows.length===1?'':'s'} • mapped ${mappedCount}/${expectedCount} fields${ignored.length?` • ignored: ${ignored.slice(0,6).join(', ')}${ignored.length>6?'…':''}`:' — all columns recognised'}.`;
    const {data:batch,error:bErr}=await sb.from('import_batches').insert({company_id:session.companyId,file_name:file?file.name:'pasted-text',source_type:parsed.type,row_count:rows.length,columns:headers,created_by:(await sb.auth.getUser()).data.user?.id}).select().single();
    if(bErr) throw bErr;
    const draftBase={batchId:batch.id,fileName:file?file.name:'pasted-text',type,rows,mapping};
    for(let i=0;i<rows.length;i+=250){
      const chunk=rows.slice(i,i+250).map((r,j)=>{
        const nr=normalizedRow(r,draftBase);
        const errors=[];
        if((type==='products'||type==='customers') && !nr.name) errors.push('Missing name');
        if(type==='expenses' && !Number.isFinite(Number(nr.amount))) errors.push('Invalid amount');
        if(type==='sales' && !Number.isFinite(Number(nr.total))) errors.push('Invalid total');
        return {batch_id:batch.id,row_number:i+j+1,raw_data:r,normalized_data:nr,validation_status:errors.length?'invalid':'valid',validation_errors:errors};
      });
      const {error}=await sb.from('import_rows').insert(chunk); if(error) throw error;
    }
    const {data:serverAnalysis,error:aErr}=await sb.rpc('analyse_import_batch',{p_batch_id:batch.id}); if(aErr) throw aErr;
    const analysis={...(serverAnalysis||{}),...analyseRows(rows,type,mapping)};
    await sb.rpc('save_import_analysis',{p_batch_id:batch.id,p_analysis:analysis});
    importDraft={...draftBase,analysis};
    renderImportReview(); status.textContent=`Staged ${rows.length.toLocaleString()} records. Review everything before importing.`;
    document.getElementById('import-review').classList.remove('hidden');
  }catch(err){console.error(err);status.textContent='';toast('Import preparation failed: '+(err.message||err),5000);}
}

function renderImportReview(){
  const d=importDraft,a=d.analysis; document.getElementById('imp-rows').textContent=a.total_rows.toLocaleString();document.getElementById('imp-missing').textContent=a.missing_values.toLocaleString();document.getElementById('imp-dupes').textContent=a.duplicate_rows.toLocaleString();document.getElementById('imp-warnings').textContent=a.warnings.toLocaleString();
  document.getElementById('imp-findings').innerHTML=`<div style="margin-bottom:12px;"><b>Strengths</b>${a.strengths.map(x=>`<div class="playbook">✓ ${importEsc(x)}</div>`).join('')}</div><div style="margin-bottom:12px;"><b>Weaknesses / disadvantages</b>${a.weaknesses.length?a.weaknesses.map(x=>`<div class="playbook">⚠ ${importEsc(x)}</div>`).join(''):'<div class="text-muted" style="margin-top:8px;">No major structural weakness was detected by the automated checks.</div>'}</div><div><b>Recommended actions</b>${a.recommendations.map(x=>`<div class="playbook">→ ${importEsc(x)}</div>`).join('')}</div>`;
  document.getElementById('imp-mapping').innerHTML=Object.entries(d.mapping).map(([f,h])=>`<div style="display:flex;justify-content:space-between;padding:7px 0;border-bottom:1px solid var(--border);font-size:12px;"><span>${importEsc(f)}</span><code>${importEsc(h)}</code></div>`).join('') || '<div class="text-muted">No fields could be mapped automatically. Change the spreadsheet headings and try again.</div>';
  const headers=[...new Set(d.rows.flatMap(r=>Object.keys(r)))].slice(0,8); document.getElementById('imp-preview-head').innerHTML='<tr>'+headers.map(h=>`<th>${importEsc(h)}</th>`).join('')+'</tr>'; document.getElementById('imp-preview-body').innerHTML=d.rows.slice(0,25).map(r=>'<tr>'+headers.map(h=>`<td>${importEsc(r[h])}</td>`).join('')+'</tr>').join('');
  if(!document.getElementById('imp-ai-btn')){
    const btn = document.createElement('button');
    btn.id = 'imp-ai-btn'; btn.className = 'btn btn-primary'; btn.style.marginTop = '12px';
    btn.textContent = 'Explain with AI';
    btn.onclick = explainImportWithAI;
    document.getElementById('imp-findings').appendChild(btn);
    const div = document.createElement('div');
    div.id = 'imp-ai-result'; div.style.marginTop = '10px';
    document.getElementById('imp-findings').appendChild(div);
  } else { document.getElementById('imp-ai-result').innerHTML = ''; }
}

/** LLM review of the stored batch analysis. Same contract as chat:
 *  server-side key, evidence-bound prose, silent fallback to the
 *  deterministic findings already on screen. */
async function explainImportWithAI(){
  const box=document.getElementById('imp-ai-result');
  if(!importDraft||!box||!session||session.role!=='company_admin')return;
  box.innerHTML='<div class="text-muted">Reviewing the staged records…</div>';
  try{
    const {data:authData,error:authError}=await sb.auth.getSession();
    const token=authData?.session?.access_token;
    if(authError||!token)throw new Error('Your session has expired. Please sign in again.');
    const response=await fetch('/api/ai',{
      method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},
      body:JSON.stringify({mode:'import_deep',batch_id:importDraft.batchId})
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||'AI import review is unavailable.');
    if(data.structured){renderStructuredAIReview(box,data.structured);return;}
    if(data.answer){box.innerHTML='<div class="playbook">✦ '+importEsc(data.answer).replace(/\*\*(.+?)\*\*/g,'<b>$1</b>').replace(/\n/g,'<br>')+'</div>';return;}
    throw new Error('AI returned no review.');
  }catch(e){
    box.innerHTML='<div class="text-muted">'+importEsc(e.message||'AI unavailable right now')+' — the automated findings above remain the audited baseline.</div>';
  }
}

/** Render structured AI findings (anomalies, patterns, cross-references, recommendations). */
function renderStructuredAIReview(box, structured){
  structured = structured && typeof structured === 'object' ? structured : {};
  const sections = [];
  const arr = v => Array.isArray(v) ? v : [];
  if(structured.summary){
    sections.push(`<div class="playbook" style="margin-bottom:12px;"><b>Executive Summary</b><br>${importEsc(structured.summary)}</div>`);
  }
  const anomalies = arr(structured.anomalies);
  if(anomalies.length){
    sections.push(`<div style="margin-bottom:12px;"><b>⚠ Anomalies (${anomalies.length})</b>${anomalies.map(a=>{
      a = a && typeof a === 'object' ? a : {};
      const rows = arr(a.rows);
      return `<div class="playbook" style="margin-top:8px;border-left:3px solid var(--warn);padding-left:8px;">
        <b>${importEsc(String(a.type||'').replace(/_/g,' '))} [${importEsc(a.severity)}]</b><br>
        ${importEsc(a.evidence)}
        ${rows.length ? `<br><small>Rows: ${importEsc(rows.join(', '))}</small>` : ''}
      </div>`;
    }).join('')}</div>`);
  }
  const patterns = arr(structured.patterns);
  if(patterns.length){
    sections.push(`<div style="margin-bottom:12px;"><b>📊 Patterns (${patterns.length})</b>${patterns.map(p=>{
      p = p && typeof p === 'object' ? p : {};
      return `<div class="playbook" style="margin-top:8px;border-left:3px solid var(--info);padding-left:8px;">
        <b>${importEsc(String(p.type||'').replace(/_/g,' '))}</b><br>
        ${importEsc(p.description)}<br>
        <small>Evidence: ${importEsc(p.evidence)}</small>
      </div>`;
    }).join('')}</div>`);
  }
  const crossRefs = arr(structured.cross_references);
  if(crossRefs.length){
    sections.push(`<div style="margin-bottom:12px;"><b>🔗 Cross-References (${crossRefs.length})</b>${crossRefs.map(c=>{
      c = c && typeof c === 'object' ? c : {};
      return `<div class="playbook" style="margin-top:8px;border-left:3px solid var(--accent);padding-left:8px;">
        <b>${importEsc(String(c.type||'').replace(/_/g,' '))}</b><br>
        ${importEsc(c.description)}<br>
        <small>Evidence: ${importEsc(c.evidence)}</small>
      </div>`;
    }).join('')}</div>`);
  }
  const recommendations = arr(structured.recommendations);
  if(recommendations.length){
    sections.push(`<div><b>🎯 Prioritized Actions (${recommendations.length})</b>${recommendations
      .slice().sort((a,b)=>((a&&a.priority)||99)-((b&&b.priority)||99))
      .map((r,i)=>{
        r = r && typeof r === 'object' ? r : {};
        return `<div class="playbook" style="margin-top:8px;border-left:3px solid var(--ok);padding-left:8px;">
        <b>${i+1}. ${importEsc(r.action)}</b><br>
        <small>Reason: ${importEsc(r.reason)}</small>
      </div>`;
      }).join('')}</div>`);
  }
  if(!sections.length){
    box.innerHTML = '<div class="text-muted">AI returned no structured findings — the automated analysis above remains the baseline.</div>';
  } else {
    box.innerHTML = sections.join('');
  }
}

function normalizedRow(r,d){
  const m=d.mapping,t=d.type;
  const get=f=>m[f]?r[m[f]]:'';
  if(t==='products') return {name:String(get('name')).trim(),category:String(get('category')||'').trim()||null,cost:importNum(get('cost'))??0,price:importNum(get('price'))??0,stock:Math.round(importNum(get('stock'))??0),reorder:Math.round(importNum(get('reorder'))??0),updated_by:session.name};
  if(t==='customers') return {name:String(get('name')).trim(),phone:String(get('phone')||'').trim()||null,total_spent:importNum(get('total_spent'))??0,balance_due:importNum(get('balance_due'))??0,last_purchase:importDate(get('last_purchase')),visits:Math.round(importNum(get('visits'))??0),tier:'Imported'};
  if(t==='expenses') return {time:importDate(get('date'))||new Date().toISOString(),category:String(get('category')||'Other').trim(),note:String(get('note')||'').trim()||null,amount:importNum(get('amount'))??0,flag:false,reason:null,logged_by:session.name};
  const total=importNum(get('total'))??0,qty=importNum(get('qty'))??1,price=importNum(get('price'))??(qty?total/qty:total);
  return {invoice_no:String(get('invoice_no')||'').trim()||null,time:importDate(get('date'))||new Date().toISOString(),items:get('product')?[{name:String(get('product')).trim(),qty,price}]:[],subtotal:importNum(get('subtotal'))??total,discount:importNum(get('discount'))??0,vat:importNum(get('vat'))??0,total,cost:importNum(get('cost'))??0,customer_name:String(get('customer_name')||'').trim()||null,payment:String(get('payment')||'').trim()||null,recorded_by:session.name};
}

async function commitImport(){
  if(!importDraft || !session || session.role!=='company_admin') return;
  const d=importDraft; const table=d.type==='sales'?'sales':d.type;
  const rows=d.rows.map(r=>normalizedRow(r,d)).filter(r=>d.type==='products'?r.name:d.type==='customers'?r.name:true).map(r=>({id:crypto.randomUUID(),company_id:session.companyId,...r}));
  if(!rows.length){toast('Nothing valid to import.');return;}
  if(d.analysis.duplicate_rows || d.analysis.warnings){ if(!confirm(`ChiiTech found ${d.analysis.warnings} warning(s). Import the reviewed records anyway?`)) return; }
  try{
    const {data:importedCount,error:commitError}=await sb.rpc('commit_import_batch',{p_batch_id:d.batchId,p_record_type:d.type});
    if(commitError) throw commitError;
    const actualCount=Number(importedCount||0);

    if(typeof addAuditLog==='function') addAuditLog('import.completed',`Imported ${rows.length} ${d.type} records from ${d.fileName}`);
    toast(`Imported ${actualCount.toLocaleString()} records successfully.`,5000); cancelImport(); state=await loadBusiness(session.companyId); if(typeof renderSection==='function' && typeof currentSection!=='undefined' && currentSection){ try{ renderSection(currentSection); }catch(e){} }
  }catch(err){console.error(err);toast('Import failed. The staged records were not promoted into the business tables. Review the import batch and try again. '+(err.message||''),7000);}
}
function cancelImport(){importDraft=null;document.getElementById('import-review').classList.add('hidden');document.getElementById('import-status').textContent='';document.getElementById('import-file').value='';}
