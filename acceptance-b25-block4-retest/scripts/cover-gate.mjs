const API='http://127.0.0.1:3000/api';
async function req(m,p,{token,body}={}){const r=await fetch(API+p,{method:m,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},body:body===undefined?undefined:JSON.stringify(body)});const t=await r.text();let j;try{j=JSON.parse(t)}catch{j={raw:t}}return{status:r.status,body:j}}
const login=async p=>(await req('POST','/auth/login',{body:{phone:p,code:'123456'}})).body.data.accessToken;
const m=await login('13800000000');
const sfx=String(Date.now()).slice(-6);
const mk=(o)=>({type:'SCRIPT',durationMin:120,minPlayers:4,maxPlayers:8,pricePackage:128800,priceSeat:16800,description:'封面门禁验证：二十字以上简介，用于确认软删后无有效封面不能提交审核。',aiDeclaration:true,...o});
// A：先有封面，再清空封面（软删），提交应 422
const a=await req('POST','/store/themes?shopId=1',{token:m,body:mk({name:`封面门禁A${sfx}`,coverUrl:'https://example.com/a1.jpg'})});
const aId=a.body.data.themeId;
const ua=await req('POST',`/store/themes/${aId}/update`,{token:m,body:mk({name:`封面门禁A${sfx}`,coverUrl:null})});
const sa=await req('POST',`/store/themes/${aId}/submit-review`,{token:m});
// B：一直有封面，提交应 201
const b=await req('POST','/store/themes?shopId=1',{token:m,body:mk({name:`封面门禁B${sfx}`,coverUrl:'https://example.com/b1.jpg'})});
const bId=b.body.data.themeId;
const sb=await req('POST',`/store/themes/${bId}/submit-review`,{token:m});
console.log(JSON.stringify({aId,aCreate:a.status,aClearCover:ua.status,aSubmit:sa.status,aMsg:sa.body?.message,bId,bSubmit:sb.status,bRisk:sb.body?.data?.riskLevel}));
