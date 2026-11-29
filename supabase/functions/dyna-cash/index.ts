Deno.serve(async (req: Request) => {
 const origin=req.headers.get("origin")||"";
 const allowed=["https://dynacad.carrefour.com","https://oreaweb.github.io"];
 const headers={"Access-Control-Allow-Origin":allowed.includes(origin)?origin:"null","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin","Content-Type":"application/json","Cache-Control":"no-store"};
 const respond=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers});
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return respond({message:"Méthode refusée"},405);
 if(origin&&!allowed.includes(origin))return respond({message:"Origine refusée"},403);
 try {
 const raw=await req.text();if(raw.length>8192)return respond({message:"Requête trop grande"},413);
 const data=JSON.parse(raw); if(!data||typeof data!=="object"||Array.isArray(data))return respond({message:"Requête invalide"},400);
 const action=data.action;
 const admin=["admin_stores","admin_store","admin_code","admin_reveal_code","admin_terminals","admin_revoke","admin_prices","admin_history"];
 if(!admin.includes(action)&&!["enroll","get","save","verify","history_page"].includes(action))return respond({message:"Action inconnue"},400);
 const url=Deno.env.get("SUPABASE_URL")!,key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
 if(!url||!key)return respond({message:"Service indisponible"},503);
 if(admin.includes(action)){
   const auth=req.headers.get("Authorization");
   if(!auth?.startsWith("Bearer "))return respond({message:"Connexion requise"},401);
   const r=await fetch(url+"/auth/v1/user",{headers:{apikey:key,Authorization:auth}});
   if(!r.ok)return respond({message:"Session expirée"},401);
   const user=await r.json();if(user.id!=="7e7f6c20-f84f-40d0-8f44-e196729f8831")return respond({message:"Accès refusé"},403);
 }
 delete data.action;
 const r=await fetch(url+"/rest/v1/rpc/dyna_cash_api",{method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify({p_action:action,p_data:data})});
 const body=await r.json();
 if(!r.ok){
  if(body.code==="28000")return respond({message:"Association ou terminal non autorisé"},401);
  if(body.code==="40001")return respond({message:"Prix modifié : actualisez avant de confirmer"},409);
  if(body.code==="P0001"||body.code==="22P02")return respond({message:body.code==="P0001"?body.message:"Données invalides"},400);
  return respond({message:"Service prix caisse indisponible"},503);
 }
 if(action==="enroll"&&body?.error==="association_refused")return respond({message:"Code d'association incorrect"},401);
 if(action==="enroll"&&body?.error==="enrollment_rate_limit")return respond({message:"Trop de tentatives. Réessayez dans une minute."},429);
 return respond(body);
 }catch(_){return respond({message:"Requête invalide ou service indisponible"},400)}
});