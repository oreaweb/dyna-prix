// ==UserScript==
// @name         Dyna Prix
// @namespace    local.dynaprix
// @version      0.9.11
// @description  Recherche/scan EAN Dynacad et calcule un prix de vente TTC à partir du prix d'achat HT, de la TVA et de la majoration.
// @match        https://dynacad.carrefour.com/*
// @updateURL    https://raw.githubusercontent.com/oreaweb/dyna-prix/main/dyna-prix.user.js
// @downloadURL  https://raw.githubusercontent.com/oreaweb/dyna-prix/main/dyna-prix.user.js
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(() => {
  "use strict";


  const UPDATE_RESTORE_KEY="dynaprix|after-update";
  function saveUpdateState(){
    const panel=document.getElementById("dynaprix-app");
    if(!panel||panel.style.display==="none")return;
    const query=document.getElementById("dp-ean")?.value||"";
    const hasResult=document.getElementById("dp-result")?.style.display==="block";
    sessionStorage.setItem(UPDATE_RESTORE_KEY,JSON.stringify({time:Date.now(),query,hasResult,margin:document.getElementById("dp-margin")?.value||"",marginOverride:hasResult&&Number(document.getElementById("dp-margin")?.value)!==defaultMargin(),scroll:document.getElementById("dp-panel")?.scrollTop||0}));
  }
  async function restoreUpdateState(){
    let state;try{state=JSON.parse(sessionStorage.getItem(UPDATE_RESTORE_KEY)||"null")}catch(_){}
    sessionStorage.removeItem(UPDATE_RESTORE_KEY);
    if(!state||Date.now()-state.time>120000)return;
    openApp();
    const input=document.getElementById("dp-ean");
    if(!input)return;
    input.value=state.query||"";
    input.dispatchEvent(new Event("input",{bubbles:true}));
    if(state.hasResult&&state.query){
      const restoredMargin=state.marginOverride===true&&typeof state.margin==="string"&&state.margin.trim()!==""?Number(state.margin):undefined;
      try{await searchProduct({restoredMargin})}catch(_){}
    }
    const panel=document.getElementById("dp-panel");
    if(panel)panel.scrollTop=state.scroll||0;
  }

  const STORAGE_HISTORY = "dynaprix-history";
  const STORAGE_SETTINGS = "dynaprix-settings";
  const STORAGE_TORCH = "dynaprix-torch";
  const STORAGE_RECOVERY = "dynaprix-auth-recovery";
  let product = null;
  // Statistiques globales : aucun EAN, prix, magasin ni identifiant d'appareil transmis.
  const STATS_URL = "https://npgxpdcedhmouhduphte.supabase.co/rest/v1/dyna_stats_events";
  const STATS_KEY = "sb_publishable_F03AVvc9_J9CiMDzrPKDzQ_wczs5Zfp";
  
const DYNA_SCRIPT_VERSION="0.9.11";
const DYNA_SCRIPT_URL="https://raw.githubusercontent.com/oreaweb/dyna-prix/main/dyna-prix.user.js";
function dynaVersionParts(v){return String(v).split(".").map(x=>Number(x)||0)}
function dynaIsNewer(remote,local){const a=dynaVersionParts(remote),b=dynaVersionParts(local);for(let i=0;i<Math.max(a.length,b.length);i++){if((a[i]||0)!==(b[i]||0))return (a[i]||0)>(b[i]||0)}return false}
// Vérification périodique, même lorsque la fenêtre de l’outil reste ouverte.
setInterval(dynaCheckUpdate,5*60*1000);
async function dynaCheckUpdate(){
  const banner=document.getElementById("dp-update-banner");
  if(!banner)return;
  try{
    const response=await fetch(DYNA_SCRIPT_URL+"?check="+Date.now(),{cache:"no-store"});
    if(!response.ok)return;
    const source=await response.text();
    const found=source.match(/^\/\/\s*@version\s+(\d+(?:\.\d+)*)/m);
    if(!found||!dynaIsNewer(found[1],DYNA_SCRIPT_VERSION)){banner.style.display="none";return}
    banner.style.display="block";
    banner.querySelector("[data-new-version]").textContent=found[1];
    banner.querySelector("button").onclick=()=>{
      let away=false,done=false;
      const started=Date.now();
      const cleanup=()=>{
        window.removeEventListener("blur",markAway);
        window.removeEventListener("focus",onReturn);
        document.removeEventListener("visibilitychange",onVisibility);
      };
      const markAway=()=>{away=true};
      const onReturn=()=>{
        if(done||!away||document.hidden||Date.now()-started<800)return;
        done=true;cleanup();
        try{saveUpdateState()}catch(_){}
        setTimeout(()=>location.reload(),700);
      };
      const onVisibility=()=>{if(document.hidden)markAway();else onReturn()};
      window.addEventListener("blur",markAway);
      window.addEventListener("focus",onReturn);
      document.addEventListener("visibilitychange",onVisibility);
      setTimeout(()=>{if(!done)cleanup()},10*60*1000);
      window.open(DYNA_SCRIPT_URL,"_blank","noopener,noreferrer");
    };
  }catch(_){/* Réseau indisponible : aucune interruption de l'outil. */}
}
function statsTerminalId(){const key="dyna|stats_terminal_id";let id=localStorage.getItem(key);if(!id){id=crypto.randomUUID?crypto.randomUUID():"10000000-1000-4000-8000-100000000000".replace(/[018]/g,c=>(Number(c)^crypto.getRandomValues(new Uint8Array(1))[0]&(15>>Number(c)/4)).toString(16));localStorage.setItem(key,id)}return id}
function stat(event) {
    try { fetch(STATS_URL, {
      method:"POST", mode:"cors", keepalive:true,
      headers:{"apikey":STATS_KEY,"Content-Type":"application/json","Prefer":"return=minimal"},
      body:JSON.stringify({tool:"prix",event,version:"0.9.11",terminal_id:statsTerminalId()})
    }).catch(() => {}); } catch (_) {} // Ne jamais bloquer le calcul de prix.
  }

  const euro = n => Number(n).toLocaleString("fr-FR", {
    style: "currency", currency: "EUR"
  });

  function getSiteEan() {
    const matches = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && /^dynacad\|[^|]+\|current_store$/.test(key)) {
        let value = localStorage.getItem(key);
        if (!value) continue;
        try { value = JSON.parse(value); } catch (_) {}
        value = String(value).replace(/^"|"$/g, "").trim();
        if (/^\d{8,14}$/.test(value)) matches.push({ key, value });
      }
    }
    if (!matches.length) {
      throw new Error("Magasin Dynacad non détecté. Sélectionnez un magasin dans Dynacad puis réessayez.");
    }
    return matches[0].value;
  }

  function getSettings() {
    const defaults = { vibration:true, sound:false, history:true, dlcControl:false, diagnostic:false, rounding:"none", quickCopy:false, defaultMargin:null };
    try { return {...defaults, ...JSON.parse(localStorage.getItem(STORAGE_SETTINGS) || "{}")}; }
    catch (_) { return defaults; }
  }

  // Le calendrier standard bascule à minuit en France métropolitaine.
  const DEFAULT_MARGIN_CHANGE_AT = Date.parse("2027-01-07T00:00:00+01:00");
  function standardMargin(now = Date.now()) {
    return now >= DEFAULT_MARGIN_CHANGE_AT ? 37 : 35;
  }
  function validMargin(value) {
    return typeof value === "number" && Number.isFinite(value) && value >= 0;
  }
  function resolveDefaultMargin(settings, now = Date.now()) {
    return validMargin(settings.defaultMargin) ? settings.defaultMargin : standardMargin(now);
  }
  function defaultMargin() {
    return resolveDefaultMargin(getSettings());
  }

  function saveSettings(settings) {
    localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(settings));
  }

  const STORAGE_DIAG = "dynaprix_diagnostic";

  function diagnosticLog(message) {
    if (!getSettings().diagnostic) return;
    let logs = [];
    try { logs = JSON.parse(localStorage.getItem(STORAGE_DIAG) || "[]"); } catch (_) {}
    const now = new Date();
    logs.push(now.toLocaleDateString("fr-FR") + " " + now.toLocaleTimeString("fr-FR") + " — " + message);
    if (logs.length > 80) logs = logs.slice(-80);
    localStorage.setItem(STORAGE_DIAG, JSON.stringify(logs));
    const box = document.getElementById("dp-diagnostic-log");
    if (box) box.value = logs.join("\n");
  }

  function diagnosticText() {
    try { return JSON.parse(localStorage.getItem(STORAGE_DIAG) || "[]").join("\n"); }
    catch (_) { return ""; }
  }

  async function getStoreName(siteEan) {
    try {
      const token = await authenticate();
      const r = await fetch("/api/stores/search?size=2", {
        method:"POST",
        credentials:"include",
        headers:{
          "Content-Type":"application/json",
          "Authorization":"Bearer " + token
        },
        body:JSON.stringify({filters:{}})
      });
      if (!r.ok) return "";
      const data = await r.json();
      const stores = Array.isArray(data) ? data :
        (Array.isArray(data.data) ? data.data :
        (Array.isArray(data.content) ? data.content : []));
      const store = stores.find(s => String(s?.stoEan || s?.siteEan || "") === String(siteEan));
      return store?.storeDesc || store?.label || store?.name || "";
    } catch (_) {
      return "";
    }
  }

  function showProductAnomalies() {
    const box = document.getElementById("dp-anomalies");
    if (!box || !product) return;
    const warnings = [];

    const purchase = Number(product.purchasePrice);
    if (!Number.isFinite(purchase) || purchase <= 0) warnings.push("Prix d'achat absent ou nul");

    const vat = Number(product.vatPct);
    if (!Number.isFinite(vat) || vat < 0) warnings.push("TVA absente ou invalide");

    if (product.notOrderableReason) {
      warnings.push("Produit non commandable : " + product.notOrderableReason);
    }

    const dlcc = Number(product.dlcc);
    if (product.dlcc != null && (!Number.isFinite(dlcc) || dlcc < 0)) warnings.push("DLCC invalide");

    if (warnings.length) {
      box.innerHTML = "⚠️ " + warnings.map(escapeHtml).join("<br>⚠️ ");
      box.style.display = "block";
    } else {
      box.textContent = "";
      box.style.display = "none";
    }
  }

  function scanFeedback() {
    const settings = getSettings();
    if (settings.vibration && navigator.vibrate) navigator.vibrate(80);
    if (settings.sound) {
      try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        const ctx = new Ctx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = 880;
        gain.gain.setValueAtTime(0.08, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
        osc.connect(gain); gain.connect(ctx.destination);
        osc.start(); osc.stop(ctx.currentTime + 0.12);
      } catch (_) {}
    }
  }

  function getCookie(name) {
    const row = document.cookie.split("; ").find(r => r.startsWith(name + "="));
    return row ? decodeURIComponent(row.split("=").slice(1).join("=")) : null;
  }

  function addLauncher() {
    if (!document.body || document.getElementById("dynaprix-launcher")) return;
    const b = document.createElement("button");
    b.id = "dynaprix-launcher";
    b.type = "button";
    b.textContent = "🛒 Dyna Prix";
    Object.assign(b.style, {
      position:"fixed", right:"18px", bottom:"18px", zIndex:"999998",
      border:"0", borderRadius:"999px", padding:"20px 28px",
      background:"#1769e0", color:"#fff", fontWeight:"800",
      fontSize:"20px", boxShadow:"0 5px 20px rgba(0,0,0,.25)", cursor:"pointer"
    });
    b.style.setProperty("bottom", "calc(18px + env(safe-area-inset-bottom, 0px))");
    b.style.setProperty("right", "calc(18px + env(safe-area-inset-right, 0px))");
    b.onclick = openApp;
    document.body.appendChild(b);
  }

  function openApp() {
    stat("open");
    const old = document.getElementById("dynaprix-app");
    if (old) {
      if (old.style.display === "none") {
        old.style.display = "";
        dynaCheckUpdate();
        return;
      }
      old.remove();
      return;
    }

    const app = document.createElement("div");
    app.id = "dynaprix-app";
    let recoveryAtOpen = null;
    try { recoveryAtOpen = JSON.parse(sessionStorage.getItem(STORAGE_RECOVERY) || "null"); } catch (_) {}
    const recoveryOverlay = recoveryAtOpen?.query && recoveryAtOpen.reloaded === true && Date.now() - Number(recoveryAtOpen.time || 0) < 120000
      ? '<div id="dp-recovery-overlay" style="position:fixed;inset:0;z-index:1000001;background:rgba(255,255,255,.92);display:flex;align-items:flex-start;justify-content:center;padding-top:18vh;box-sizing:border-box;font-family:Arial,sans-serif"><div style="background:#fff;border-radius:16px;padding:20px 24px;box-shadow:0 8px 35px rgba(0,0,0,.22);text-align:center;max-width:330px"><div style="font-size:30px;margin-bottom:10px">⏳</div><div style="font-size:18px;font-weight:800;color:#172033">Veuillez patienter…</div><div style="margin-top:7px;color:#687386;font-size:14px">Renouvellement de la session Dynacad en cours.<br>Votre recherche va reprendre automatiquement.</div></div></div>'
      : "";
    app.innerHTML = recoveryOverlay + `
      <div id="dp-shell" style="position:fixed;top:6px;bottom:6px;left:50%;transform:translateX(-50%);width:calc(100vw - 12px);max-width:410px;box-sizing:border-box;display:flex;flex-direction:column;overflow:hidden;background:#fff;color:#172033;z-index:999999;border-radius:16px;box-shadow:0 8px 35px rgba(0,0,0,.28);font-family:Arial,sans-serif">
      <style>#dp-shell.dp-compact #dp-scan{display:none!important}#dp-other-actions>summary{display:none;cursor:pointer}#dp-shell.dp-compact #dp-other-actions>summary{display:block;list-style:none}#dp-other-actions>summary::-webkit-details-marker{display:none}#dp-other-actions[open]>summary .dp-other-arrow{transform:rotate(180deg)}#dp-shell.dp-compact #dp-result>hr{margin:6px 0!important}#dp-shell.dp-compact #dp-label{margin-bottom:5px!important}#dp-shell.dp-compact #dp-result .dp-proposed{margin-top:7px!important;padding-top:7px!important;padding-bottom:7px!important}#dp-shell.dp-compact #dp-status{margin-top:4px!important}</style>
      <div id="dp-panel" style="flex:1;min-height:0;box-sizing:border-box;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;padding:10px 16px 8px">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <div style="display:flex;align-items:baseline;gap:8px;flex-wrap:wrap"><h2 style="margin:0">🛒 Dyna Prix</h2><span style="font-size:11px;color:#8a94a6;font-weight:normal">v0.9.11 • 17/12/2026 19h47 <span id="dp-site-ean"></span></span></div>
          <button id="dp-close" style="border:0;background:none;font-size:22px;cursor:pointer">✕</button>
        </div>
        <div id="dp-update-banner" style="display:none;margin:9px 0 12px;padding:12px;background:#fff4df;border:1px solid #edc875;border-radius:11px;color:#6e4700;font-size:13px"><div style="font-weight:800;font-size:14px">🔄 Nouvelle version disponible</div><div style="margin:5px 0 10px">Version <b data-new-version></b> disponible. Vous pouvez continuer à utiliser l'outil en attendant.</div><div style="margin:0 0 10px;padding:9px;background:#fffaf0;border-radius:7px;line-height:1.5"><b>Comment faire ?</b> Cliquez ci-dessous, puis dans la page Tampermonkey qui va s'afficher, cliquez sur <b>« Mettre à jour »</b> pour confirmer, Après la mise à jour, revenez sur l'onglet Dynacad si nécessaire pour terminer l'installation. La page s'actualisera automatiquement et l'outil se rouvrira.</div><button type="button" style="width:100%;padding:11px;background:#a96508;color:white;border:0;border-radius:9px;font-weight:800;font-size:14px;cursor:pointer">⬇ Mettre à jour maintenant</button></div>
        <label style="display:block;margin-top:7px"><b>EAN ou libellé produit</b></label>
        <div style="display:flex;gap:8px;margin-top:6px">
          <div style="position:relative;flex:1;min-width:0">
            <input id="dp-ean" autocomplete="off" placeholder="Scanner un EAN ou saisir un libellé"
              style="width:100%;box-sizing:border-box;padding:9px 34px 9px 10px;font-size:16px;border:1px solid #bbb;border-radius:9px">
            <button id="dp-ean-clear" type="button" title="Vider l'EAN" aria-label="Vider l'EAN"
              style="display:none;position:absolute;right:5px;top:50%;transform:translateY(-50%);width:28px;height:28px;padding:0;border:0;background:transparent;color:#687386;font-size:18px;line-height:28px;cursor:pointer">✕</button>
          </div>
          <button id="dp-search" style="padding:9px 13px;background:#1769e0;color:white;border:0;
            border-radius:9px;font-weight:bold;cursor:pointer">Rechercher</button>
        </div>
        <button id="dp-scan" style="width:100%;height:58px;margin-top:7px;padding:10px;background:#172033;color:white;border:0;
          border-radius:11px;font-weight:bold;font-size:18px;cursor:pointer">📷 Scanner un code-barres</button>
        <details id="dp-other-actions" open style="margin-top:5px">
          <summary style="padding:5px 8px;font-size:13px;font-weight:bold;color:#687386;border:1px solid #d7dde6;border-radius:8px">Autres actions <span class="dp-other-arrow" style="display:inline-block;float:right">⌄</span></summary>
        <div style="display:flex;gap:7px;margin-top:5px">
          <button id="dp-photo" type="button" style="flex:1;padding:11px 5px;background:white;border:1px solid #aeb9c9;border-radius:9px;font-weight:bold;cursor:pointer">🖼️ Importer une photo</button>
          <button id="dp-photo-camera" type="button" style="flex:1;padding:11px 5px;background:white;border:1px solid #aeb9c9;border-radius:9px;font-weight:bold;cursor:pointer">📸 Prendre une photo</button>
        </div>
        <input id="dp-photo-file" type="file" accept="image/*" style="display:none">
        <input id="dp-photo-capture" type="file" accept="image/*" capture="environment" style="display:none">
        <details id="dp-barcode-box" style="display:none;margin-top:8px;border:1px solid #d7dde6;border-radius:10px;background:#fff">
          <summary style="padding:10px 12px;font-weight:bold;cursor:pointer">▤ Afficher le code-barres de cet EAN</summary>
          <div style="padding:4px 12px 12px">
            <div id="dp-barcode-msg" style="font-size:13px;color:#687386;margin-bottom:7px">Saisissez un EAN-13 ci-dessus.</div>
            <svg id="dp-barcode-svg" role="img" aria-label="Code-barres EAN-13" style="display:none;width:100%;height:auto;background:#fff"></svg>
          </div>
        </details>
        </details>
        <div id="dp-camera" style="display:none;margin-top:10px">
          <video id="dp-video" playsinline muted style="width:100%;max-height:280px;background:#000;border-radius:12px"></video>
          <div style="display:flex;gap:7px;margin-top:7px">
            <button id="dp-torch" type="button" style="display:none;flex:1;padding:10px;border:1px solid #bbb;background:#fff;border-radius:9px;font-weight:bold;cursor:pointer">🔦 Allumer le flash</button>
            <button id="dp-stop" style="flex:1;padding:10px;border:1px solid #bbb;background:white;
              border-radius:9px;font-weight:bold;cursor:pointer">Arrêter la caméra</button>
          </div>
        </div>

        <div id="dp-search-results" style="display:none;margin-top:8px;border:1px solid #d7dde6;border-radius:10px;overflow:hidden;background:#fff"></div>

        <div id="dp-status" style="margin-top:7px;color:#687386"></div>

        <div id="dp-cash-fallback"><div id="dp-cash" style="display:none;margin:8px 0;padding:9px 11px;border:1px solid #c8d6e8;border-radius:10px;background:#f7faff;font-size:13px"></div></div>
        <style>#dp-cash summary{list-style:none;cursor:pointer}#dp-cash summary::-webkit-details-marker{display:none}#dp-cash .dp-cash-arrow{display:inline-block;font-size:17px;color:#687386}#dp-cash details[open]>summary .dp-cash-arrow{transform:rotate(180deg)}#dp-cash .dp-cash-row{display:flex;align-items:center;justify-content:space-between;gap:7px;flex-wrap:wrap}</style>
        <div id="dp-result" style="display:none">
          <hr style="margin:11px 0;border:0;border-top:1px solid #ddd">
          <div style="display:flex;align-items:stretch;gap:10px">
            <div style="width:80px;flex:0 0 80px;align-self:stretch;max-height:110px;border-radius:9px;background:#f3f5f8;overflow:hidden;display:flex;align-items:center;justify-content:center">
              <img id="dp-product-photo" alt="Photo du produit" style="width:100%;height:100%;object-fit:contain;background:#fff;display:none">
              <span data-photo-fallback style="color:#a0a8b5;font-size:28px">▧</span>
            </div>
            <div style="flex:1;min-width:0">
              <h3 id="dp-label" title="Ouvrir ce produit dans Dynacad" style="margin:0 0 9px;font-size:18px;line-height:1.2;cursor:pointer;text-decoration:underline;text-decoration-style:dotted;text-underline-offset:3px"></h3>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
                <div style="background:#f3f5f8;padding:8px;border-radius:10px;text-align:center"><small>Prix achat HT</small><br><b id="dp-purchase" style="font-size:19px"></b></div>
                <div style="background:#f3f5f8;padding:8px;border-radius:10px;text-align:center"><small>TVA</small><br><b id="dp-vat" style="font-size:19px"></b></div>
              </div>
            </div>
          </div>
          <div id="dp-anomalies" style="display:none;margin:0 0 10px;padding:9px 11px;background:#fff4e5;color:#8a5700;border-radius:10px;font-size:14px;font-weight:bold"></div>

          <hr style="margin:11px 0;border:0;border-top:1px solid #ddd">
          <label><b>Majoration sur le prix d'achat HT</b></label>
          <div style="display:flex;align-items:center;gap:7px;margin-top:6px">
            <button id="dp-margin-minus5" type="button" style="height:42px;padding:0 10px;border:1px solid #bbb;background:#fff;border-radius:9px;font-size:16px;font-weight:bold;cursor:pointer">−5</button>
            <button id="dp-margin-minus1" type="button" style="height:42px;padding:0 9px;border:1px solid #bbb;background:#fff;border-radius:9px;font-size:16px;font-weight:bold;cursor:pointer">−1</button>
            <input id="dp-margin" type="number" min="0" step="0.1"
              style="width:66px;padding:7px 5px;font-size:17px;text-align:center;border:1px solid #bbb;border-radius:9px">
            <b>%</b>
            <button id="dp-margin-plus1" type="button" style="height:42px;padding:0 9px;border:1px solid #bbb;background:#fff;border-radius:9px;font-size:16px;font-weight:bold;cursor:pointer">+1</button>
            <button id="dp-margin-plus5" type="button" style="height:42px;padding:0 10px;border:1px solid #bbb;background:#fff;border-radius:9px;font-size:16px;font-weight:bold;cursor:pointer">+5</button>
          </div>

          <div class="dp-proposed" style="margin-top:10px;padding:10px 13px;background:#eef4ff;border-radius:12px;text-align:center">
            <div style="color:#687386;font-size:17px;font-weight:bold">PRIX DE VENTE TTC PROPOSÉ</div>
            <div id="dp-salettc" style="font-size:clamp(54px,13vw,72px);font-weight:800;line-height:1.1;margin-top:4px;letter-spacing:-1px"></div>
            <div id="dp-rounded-info" style="font-size:12px;color:#687386;margin-top:3px;display:none"></div>
            <div id="dp-copy-actions" style="display:none;justify-content:center;gap:8px;margin-top:8px;flex-wrap:wrap">
              <button id="dp-copy-price" type="button" style="border:1px solid #b5c9e8;border-radius:8px;background:white;padding:7px 12px;font-weight:bold;cursor:pointer">📋 Copier le prix</button>
              <button id="dp-copy-ean" type="button" style="border:1px solid #b5c9e8;border-radius:8px;background:white;padding:7px 12px;font-weight:bold;cursor:pointer">📋 Copier l’EAN</button>
            </div>
          </div>

          <div id="dp-cash-anchor"></div>
          <div id="dp-dlc-section" style="display:none">
            <hr style="margin:11px 0;border:0;border-top:1px solid #ddd">
            <div style="font-weight:bold;font-size:16px">📅 Contrôle DLC à la réception</div>
            <div style="margin-top:4px;color:#687386">DLCC exigée : <b id="dp-dlcc" style="color:#172033"></b></div>
            <div style="margin-top:3px;color:#687386">DLC minimale acceptable : <b id="dp-dlc-min" style="color:#172033"></b></div>
            <label style="display:block;margin-top:7px"><b>DLC inscrite sur le produit</b></label>
            <div style="display:flex;gap:7px;margin-top:4px">
              <input id="dp-dlc-date" type="text" inputmode="numeric" autocomplete="off" placeholder="JJ/MM/AAAA ou JJMMAA"
                style="flex:1;min-width:0;box-sizing:border-box;padding:8px 10px;font-size:16px;border:1px solid #bbb;border-radius:9px">
              <button id="dp-dlc-calendar-btn" type="button" title="Choisir dans le calendrier"
                style="width:48px;border:1px solid #bbb;border-radius:9px;background:#fff;font-size:22px;cursor:pointer">📅</button>
              <input id="dp-dlc-calendar" type="date" tabindex="-1"
                style="position:absolute;opacity:0;pointer-events:none;width:1px;height:1px">
            </div>
            <div id="dp-dlc-result" style="display:none;margin-top:7px;padding:9px 10px;border-radius:10px;font-weight:bold"></div>
          </div>


        </div>

        <div style="margin-top:14px;border-top:1px solid #ddd;padding-top:11px">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <b>🕘 Derniers produits <span id="dp-history-count" style="font-size:12px;color:#687386;font-weight:normal"></span></b>
            <button id="dp-history-clear" type="button" style="border:0;background:none;color:#687386;cursor:pointer;font-size:12px">Effacer</button>
          </div>
          <input id="dp-history-search" type="search" placeholder="🔎 Rechercher un produit ou un EAN…" style="width:100%;box-sizing:border-box;margin-top:8px;padding:9px;border:1px solid #cbd1dc;border-radius:9px;font-size:14px">
          <div id="dp-history" style="margin-top:6px;max-height:235px;overflow-y:auto;overscroll-behavior:contain"></div>
        </div>

        <details id="dp-settings" style="margin-top:12px;border-top:1px solid #ddd;padding-top:10px">
          <summary style="font-weight:bold;cursor:pointer">⚙️ Paramètres</summary>
          <div style="display:grid;gap:8px;margin-top:9px;font-size:14px">
            <div style="background:#f3f6fa;padding:10px;border-radius:9px">
              <label for="dp-set-default-margin"><b>Majoration par défaut (%)</b></label>
              <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-top:6px">
                <input id="dp-set-default-margin" type="number" min="0" step="any" inputmode="decimal" style="width:85px;box-sizing:border-box;padding:8px;font-size:16px;border:1px solid #bbb;border-radius:8px">
                <b>%</b>
                <button id="dp-set-margin-save" type="button" style="padding:8px 10px;border:1px solid #aeb9c9;border-radius:8px;background:white;font-weight:bold">Enregistrer</button>
              </div>
              <div id="dp-set-margin-info" role="status" style="margin-top:6px;font-size:12px;color:#687386"></div>
              <button id="dp-set-margin-auto" type="button" style="margin-top:7px;padding:7px 9px;border:1px solid #aeb9c9;border-radius:7px;background:white">Rétablir le taux automatique</button>
              <div style="font-size:12px;color:#687386;margin-top:5px">Automatique : 35 % jusqu'au 06/01/2027, puis 37 % dès le 07/01/2027. Une modification ponctuelle sur un article n'affecte pas le taux par défaut.</div>
            </div>
            <label><input id="dp-set-vibration" type="checkbox"> Vibration après scan</label>
            <label><input id="dp-set-sound" type="checkbox"> Bip après scan</label>
            <label><input id="dp-set-history" type="checkbox"> Conserver l'historique</label>
            <label><input id="dp-set-dlc" type="checkbox"> Activer le contrôle DLC</label>
            <label>Arrondi intelligent du prix TTC
              <select id="dp-set-rounding" style="display:block;width:100%;margin-top:5px;padding:8px;border:1px solid #bbb;border-radius:8px">
                <option value="none">Prix exact (par défaut)</option>
                <option value="05">Arrondir aux 0 ou 5 centimes supérieurs</option>
              </select>
            </label>
            <label><input id="dp-set-quick-copy" type="checkbox"> Afficher les boutons de copie rapide (prix et EAN)</label>
            <label><input id="dp-cash-enabled" type="checkbox"> Activer le suivi des prix caisse</label>
            <div id="dp-cash-options" style="display:none;padding:9px;background:#f3f6fa;border-radius:8px">
              <label>Vérification à prévoir après <input id="dp-cash-warn" type="number" min="1" max="3650" style="width:65px"> jours</label><br>
              <label>Vérification urgente après <input id="dp-cash-old" type="number" min="1" max="3650" style="width:65px"> jours</label><br>
              <button id="dp-cash-forget" type="button" style="margin-top:7px;padding:8px">Dissocier ce terminal de ce magasin</button>
              <div id="dp-cash-config-msg" style="font-size:12px;margin-top:5px"></div>
            </div>
            <label><input id="dp-set-diagnostic" type="checkbox"> Mode diagnostic</label>
            <div id="dp-diagnostic-tools" style="display:none">
              <textarea id="dp-diagnostic-log" readonly style="width:100%;height:120px;box-sizing:border-box;font-size:11px"></textarea>
              <div style="display:flex;gap:6px;margin-top:5px">
                <button id="dp-diagnostic-copy" type="button" style="flex:1;padding:7px">Copier</button>
                <button id="dp-diagnostic-clear" type="button" style="flex:1;padding:7px">Effacer</button>
              </div>
            </div>
          </div>
        </details>
      </div>
      <div id="dp-next-footer" style="display:none;flex:none;padding:6px 16px 10px;background:#fff;border-top:1px solid #e8edf3">
        <button id="dp-next-scan" type="button" style="width:100%;height:58px;background:#1769e0;color:#fff;border:0;border-radius:11px;font-size:18px;font-weight:bold;box-shadow:0 3px 12px rgba(0,0,0,.18);cursor:pointer">📷 Scanner le produit suivant</button>
      </div>
      </div>`;

    document.body.appendChild(app);
    const resultView=app.querySelector("#dp-result"),shell=app.querySelector("#dp-shell"),other=app.querySelector("#dp-other-actions"),footer=app.querySelector("#dp-next-footer");
    let compact=null;
    const syncLayout=()=>{
      const found=resultView.style.display==="block";
      if(found===compact)return;
      compact=found;
      shell.classList.toggle("dp-compact",found);
      other.open=!found;
      footer.style.display=found?"block":"none";
      if(found)app.querySelector("#dp-barcode-box").open=false;
    };
    new MutationObserver(syncLayout).observe(resultView,{attributes:true,attributeFilter:["style"]});
    syncLayout();
    dynaCheckUpdate();
    cashInit();
    const terminalFooter=document.createElement("div");
    terminalFooter.style.cssText="margin-top:12px;padding:9px 0 3px;text-align:center;color:#8a94a6;font-size:10px;overflow-wrap:anywhere";
    terminalFooter.textContent="Code du terminal : "+statsTerminalId().slice(0,8).toUpperCase();
    document.getElementById("dp-panel")?.appendChild(terminalFooter);


    const siteLabel = document.getElementById("dp-site-ean");
    try {
      const siteEan = getSiteEan();
      siteLabel.textContent = "(" + siteEan + ")";
      getStoreName(siteEan).then(storeName => {
        if (siteLabel && siteLabel.isConnected && storeName) {
          siteLabel.textContent = "(" + storeName + " • " + siteEan + ")";
        }
      });
    } catch (_) { siteLabel.textContent = "(site non détecté)"; }

    const margin = document.getElementById("dp-margin");
    margin.value = String(defaultMargin());

    document.getElementById("dp-close").onclick = () => { stopScanner(); app.style.display = "none"; };
    document.getElementById("dp-search").onclick = searchProduct;
    document.getElementById("dp-label").onclick = () => openProductInDynacad();
    document.getElementById("dp-scan").onclick = startScanner;
    document.getElementById("dp-photo").onclick = () => document.getElementById("dp-photo-file").click();
    document.getElementById("dp-photo-camera").onclick = () => document.getElementById("dp-photo-capture").click();
    for (const id of ["dp-photo-file","dp-photo-capture"]) {
      document.getElementById(id).addEventListener("change",async e=>{
        const file=e.target.files?.[0];e.target.value="";
        if(file)await scanPhoto(file);
      });
    }
    document.getElementById("dp-barcode-box").addEventListener("toggle", e => { if (e.currentTarget.open) renderBarcode(); });
    const eanInput = document.getElementById("dp-ean");
    const eanClear = document.getElementById("dp-ean-clear");
    const updateEanClear = () => {
      const value = eanInput.value.trim();
      eanClear.style.display = value ? "block" : "none";
      const barcodeBox = document.getElementById("dp-barcode-box");
      if (barcodeBox) {
        const hasEan = /^\d{8,14}$/.test(value);
        barcodeBox.style.display = hasEan ? "block" : "none";
        if (!hasEan) barcodeBox.open = false;
      }
    };
    eanInput.addEventListener("input", () => { cashHide(); updateEanClear(); if (document.getElementById("dp-barcode-box").open) renderBarcode(); });
    updateEanClear();
    eanClear.onclick = () => {
      eanInput.value = "";
      cashHide();
      updateEanClear();
      document.getElementById("dp-result").style.display = "none";
      document.getElementById("dp-search-results").style.display = "none";
      document.getElementById("dp-status").textContent = "";
      if (document.getElementById("dp-barcode-box").open) renderBarcode();
      eanInput.focus();
    };
    document.getElementById("dp-stop").onclick = stopScanner;
    document.getElementById("dp-ean").addEventListener("keydown", e => {
      if (e.key === "Enter") searchProduct();
    });
    margin.addEventListener("input", () => {
      calculate();
    });
    const changeMargin = delta => {
      const current = Number(margin.value) || 0;
      margin.value = Math.max(0, current + delta);
      calculate();
    };
    document.getElementById("dp-margin-minus5").onclick = () => changeMargin(-5);
    document.getElementById("dp-margin-minus1").onclick = () => changeMargin(-1);
    document.getElementById("dp-margin-plus1").onclick = () => changeMargin(1);
    document.getElementById("dp-margin-plus5").onclick = () => changeMargin(5);
    document.getElementById("dp-next-scan").onclick = () => {
      document.getElementById("dp-ean").value = "";
      document.getElementById("dp-ean").dispatchEvent(new Event("input", {bubbles:true}));
      document.getElementById("dp-result").style.display = "none";
      startScanner();
    };
    document.getElementById("dp-history-clear").onclick = () => {
      localStorage.removeItem(STORAGE_HISTORY);
      renderHistory();
    };
    document.getElementById("dp-history-search").addEventListener("input", renderHistory);
    document.getElementById("dp-history").onclick = e => {
      const del = e.target.closest("[data-delete-ean]");
      if (del) {
        e.stopPropagation();
        deleteHistory(del.dataset.deleteEan);
        return;
      }
      const row = e.target.closest("[data-ean]");
      if (row) {
        document.getElementById("dp-ean").value = row.dataset.ean;
        document.getElementById("dp-ean").dispatchEvent(new Event("input", {bubbles:true}));
        searchProduct();
      }
    };

    const settings = getSettings();
    const marginDefaultInput = document.getElementById("dp-set-default-margin");
    const marginDefaultInfo = document.getElementById("dp-set-margin-info");
    const renderMarginSetting = () => {
      const current = getSettings(), automatic = !validMargin(current.defaultMargin);
      marginDefaultInput.value = String(resolveDefaultMargin(current));
      marginDefaultInfo.textContent = automatic ? "Taux automatique actif." : "Taux personnalisé actif (prioritaire sur le calendrier).";
      marginDefaultInfo.style.color = "#687386";
    };
    const applyMarginSetting = value => {
      try {
        saveSettings({...getSettings(), defaultMargin:value});
        margin.value = String(defaultMargin());
        calculate();
        renderMarginSetting();
        marginDefaultInfo.textContent += " Enregistré.";
      } catch (_) {
        marginDefaultInfo.textContent = "Impossible d'enregistrer le réglage.";
        marginDefaultInfo.style.color = "#b00020";
      }
    };
    document.getElementById("dp-set-margin-save").onclick = () => {
      const value = marginDefaultInput.valueAsNumber;
      if (!validMargin(value)) {
        marginDefaultInfo.textContent = "Saisissez un taux positif ou nul.";
        marginDefaultInfo.style.color = "#b00020";
        return;
      }
      applyMarginSetting(value);
    };
    document.getElementById("dp-set-margin-auto").onclick = () => applyMarginSetting(null);
    marginDefaultInput.addEventListener("keydown", e => {
      if(e.key==="Enter"){e.preventDefault();document.getElementById("dp-set-margin-save").click()}
    });
    document.getElementById("dp-settings").addEventListener("toggle", e => {
      if(e.currentTarget.open)renderMarginSetting();
    });
    renderMarginSetting();
    const vib = document.getElementById("dp-set-vibration");
    const snd = document.getElementById("dp-set-sound");
    const hist = document.getElementById("dp-set-history");
    const dlcSet = document.getElementById("dp-set-dlc");
    const roundingSet = document.getElementById("dp-set-rounding");
    const quickCopySet = document.getElementById("dp-set-quick-copy");
    const diagSet = document.getElementById("dp-set-diagnostic");
    const diagTools = document.getElementById("dp-diagnostic-tools");
    const diagLog = document.getElementById("dp-diagnostic-log");
    vib.checked = settings.vibration;
    snd.checked = settings.sound;
    hist.checked = settings.history;
    dlcSet.checked = settings.dlcControl;
    diagSet.checked = settings.diagnostic;
    roundingSet.value = ["05", "none"].includes(settings.rounding) ? settings.rounding : "none";
    quickCopySet.checked = !!settings.quickCopy;
    document.getElementById("dp-copy-actions").style.display = quickCopySet.checked ? "flex" : "none";
    diagTools.style.display = settings.diagnostic ? "block" : "none";
    diagLog.value = diagnosticText();
    [vib, snd, hist, dlcSet, diagSet, roundingSet, quickCopySet].forEach(el => el.addEventListener("change", () => {
      saveSettings({...getSettings(), vibration:vib.checked, sound:snd.checked, history:hist.checked, dlcControl:dlcSet.checked, diagnostic:diagSet.checked, rounding:roundingSet.value, quickCopy:quickCopySet.checked});
      document.getElementById("dp-copy-actions").style.display = quickCopySet.checked ? "flex" : "none";
      calculate();
      diagTools.style.display = diagSet.checked ? "block" : "none";
      if (diagSet.checked) diagnosticLog("Mode diagnostic activé");
      renderHistory();
      if (product) displayDlcSection();
    }));
    const copyText = async (value, button) => {
      if (!value) return;
      try {
        await navigator.clipboard.writeText(value);
      } catch (_) {
        const input = document.createElement("textarea");
        input.value = value; input.style.position = "fixed"; input.style.opacity = "0";
        document.body.appendChild(input); input.select();
        const ok = document.execCommand("copy"); input.remove();
        if (!ok) { button.textContent = "Copie impossible"; return; }
      }
      const previous = button.textContent;
      button.textContent = "✓ Copié !";
      setTimeout(() => { if (button.isConnected) button.textContent = previous; }, 1400);
    };
    document.getElementById("dp-copy-price").onclick = () => copyText(document.getElementById("dp-salettc").textContent, document.getElementById("dp-copy-price"));
    document.getElementById("dp-copy-ean").onclick = () => copyText(String(product?.ean || document.getElementById("dp-ean").value.trim()), document.getElementById("dp-copy-ean"));
    document.getElementById("dp-diagnostic-copy").onclick = async () => {
      const txt = diagnosticText();
      try { await navigator.clipboard.writeText(txt); } catch (_) { diagLog.select(); document.execCommand("copy"); }
    };
    document.getElementById("dp-diagnostic-clear").onclick = () => {
      localStorage.removeItem(STORAGE_DIAG); diagLog.value = "";
      diagnosticLog("Journal effacé");
    };
    const dlcText = document.getElementById("dp-dlc-date");
    dlcText.addEventListener("input", () => {
      const digits = dlcText.value.replace(/\D/g, "");
      if (digits.length === 6 && /^\d{6}$/.test(dlcText.value)) {
        dlcText.value = digits.slice(0, 2) + "/" + digits.slice(2, 4) + "/20" + digits.slice(4, 6);
        dlcText.blur();
      }
      checkDlc();
    });
    const dlcCalendar = document.getElementById("dp-dlc-calendar");
    document.getElementById("dp-dlc-calendar-btn").onclick = () => {
      if (typeof dlcCalendar.showPicker === "function") dlcCalendar.showPicker();
      else dlcCalendar.click();
    };
    dlcCalendar.addEventListener("change", () => {
      if (!dlcCalendar.value) return;
      const [y, m, d] = dlcCalendar.value.split("-");
      document.getElementById("dp-dlc-date").value = d + "/" + m + "/" + y;
      checkDlc();
    });

    renderHistory();
    document.getElementById("dp-ean").focus();

    let recovery = null;
    try { recovery = JSON.parse(sessionStorage.getItem(STORAGE_RECOVERY) || "null"); } catch (_) {}
    if (recovery?.query && recovery.reloaded === true) {
      if (Date.now() - Number(recovery.time || 0) < 120000) {
        const input = document.getElementById("dp-ean");
        input.value = recovery.query;
        input.dispatchEvent(new Event("input", {bubbles:true}));
        const status = document.getElementById("dp-status");
        status.textContent = "🔄 Session Dynacad expirée — renouvellement en cours…";
        status.style.color = "#1769e0";
        status.style.fontWeight = "700";
        diagnosticLog("Après rechargement — attente de la stabilisation Dynacad");
        setTimeout(() => {
          diagnosticLog("Après rechargement — reprise automatique de la recherche");
          searchProduct();
        }, 3500);
      } else {
        sessionStorage.removeItem(STORAGE_RECOVERY);
      }
    }
  }

  function ean13Bits(ean) {
    if (!/^\d{13}$/.test(ean)) return null;
    const sum=[...ean.slice(0,12)].reduce((s,d,i)=>s+Number(d)*(i%2?3:1),0);
    if((10-(sum%10))%10!==Number(ean[12])) return null;
    const L=["0001101","0011001","0010011","0111101","0100011","0110001","0101111","0111011","0110111","0001011"],G=["0100111","0110011","0011011","0100001","0011101","0111001","0000101","0010001","0001001","0010111"],R=["1110010","1100110","1101100","1000010","1011100","1001110","1010000","1000100","1001000","1110100"],P=["LLLLLL","LLGLGG","LLGGLG","LLGGGL","LGLLGG","LGGLLG","LGGGLL","LGLGLG","LGLGGL"];
    let bits="101",p=P[Number(ean[0])];for(let i=1;i<=6;i++)bits+=(p[i-1]==="L"?L:G)[Number(ean[i])];bits+="01010";for(let i=7;i<=12;i++)bits+=R[Number(ean[i])];return bits+"101";
  }
  function renderBarcode(){
    const ean=document.getElementById("dp-ean").value.trim(),svg=document.getElementById("dp-barcode-svg"),msg=document.getElementById("dp-barcode-msg"),bits=ean13Bits(ean);
    if(!bits){svg.style.display="none";msg.style.display="block";msg.textContent=/^\d{13}$/.test(ean)?"EAN-13 invalide (clé de contrôle incorrecte).":"Saisissez un EAN-13 valide ci-dessus.";return}
    const q=10,m=2,h=82,w=(95+q*2)*m;let bars="";for(let i=0;i<bits.length;i++)if(bits[i]==="1"){const g=i<3||(i>=45&&i<50)||i>=92;bars+='<rect x="'+((i+q)*m)+'" y="4" width="'+m+'" height="'+(g?90:h)+'" fill="#000"/>'}
    svg.setAttribute("viewBox","0 0 "+w+" 116");svg.innerHTML='<rect width="100%" height="100%" fill="#fff"/>'+bars+'<text x="'+(w/2)+'" y="110" text-anchor="middle" font-family="Arial,sans-serif" font-size="15" fill="#000">'+escapeHtml(ean)+'</text>';msg.style.display="none";svg.style.display="block";
  }


  // Lecteur EAN local : aucun réseau, aucune image envoyée. Utilisé uniquement
  // quand BarcodeDetector ne fournit pas de lecteur EAN/UPC utilisable.
  const dpEANPatterns=["3211","2221","2122","1411","1132","1231","1114","1312","1213","3112"];
  const dpEANParity=["LLLLLL","LLGLGG","LLGGLG","LLGGGL","LGLLGG","LGGLLG","LGGGLL","LGLGLG","LGLGGL","LGGLGL"];
  function dpEANChecksum(s){
    if(!/^(?:\d{8}|\d{13})$/.test(s))return false;
    let sum=0;for(let i=s.length-2,w=3;i>=0;i--,w=4-w)sum+=Number(s[i])*w;
    return (10-sum%10)%10===Number(s[s.length-1]);
  }
  function dpEANPatternError(runs,i,pattern,module){
    let total=0;for(let j=0;j<pattern.length;j++)total+=runs[i+j]||0;
    const unit=total/pattern.reduce((a,b)=>a+b,0);
    if(!unit||unit<module*.60||unit>module*1.55)return Infinity;
    let error=0;for(let j=0;j<pattern.length;j++){
      const e=Math.abs(runs[i+j]/unit-pattern[j]);if(e>.72)return Infinity;error+=e;
    }
    return error/pattern.length;
  }
  function dpEANReadDigit(runs,i,module,allowG){
    let best=null,second=Infinity;
    for(let d=0;d<10;d++){
      const l=dpEANPatterns[d].split("").map(Number);
      for(const type of allowG?["L","G"]:["L"]){
        const err=dpEANPatternError(runs,i,type==="G"?l.slice().reverse():l,module);
        if(err<(best?.err??Infinity)){second=best?.err??Infinity;best={d,type,err}}else if(err<second)second=err;
      }
    }
    return best&&best.err<=.40&&second-best.err>.035?best:null;
  }
  function dpEANDecodeRuns(runs,firstDark){
    for(let i=0;i<runs.length-43;i++){
      if(((i%2===0)!==firstDark))continue;
      const module=(runs[i]+runs[i+1]+runs[i+2])/3;
      if(module<.85||dpEANPatternError(runs,i,[1,1,1],module)>.30)continue;
      if(i===0||runs[i-1]<module*3)continue;
      for(const count of [6,4]){
        const mid=i+3+count*4,end=mid+5+count*4;
        if(end+3>=runs.length||runs[end+3]<module*3||dpEANPatternError(runs,mid,[1,1,1,1,1],module)>.30||dpEANPatternError(runs,end,[1,1,1],module)>.30)continue;
        let left="",right="",parity="",valid=true;
        for(let j=0;j<count;j++){
          const a=dpEANReadDigit(runs,i+3+j*4,module,count===6),b=dpEANReadDigit(runs,mid+5+j*4,module,false);
          if(!a||!b){valid=false;break}
          left+=a.d;right+=b.d;parity+=a.type;
        }
        if(!valid)continue;
        const prefix=count===6?dpEANParity.indexOf(parity):"";
        if(prefix===-1)continue;
        const code=String(prefix)+left+right;
        if(dpEANChecksum(code))return code;
      }
    }
    return null;
  }
  function dpEANDecodeLine(values){
    let lo=255,hi=0;for(const v of values){if(v<lo)lo=v;if(v>hi)hi=v;}
    if(hi-lo<45)return null;
    // Plusieurs seuils pour les éclairages et impressions variables.
    for(const fraction of [.5,.4,.6]){
      const threshold=lo+(hi-lo)*fraction;
      let dark=values[0]<threshold,firstDark=dark,n=0;const runs=[];
      for(const v of values){const b=v<threshold;if(b===dark)n++;else{runs.push(n);n=1;dark=b}}runs.push(n);
      const hit=dpEANDecodeRuns(runs,firstDark)||dpEANDecodeRuns(runs.slice().reverse(),dark);
      if(hit)return hit;
    }
    return null;
  }
  function dpEANLocalDetector(){
    const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d",{willReadFrequently:true});
    if(!ctx)throw new Error("Lecteur de codes-barres indisponible.");
    return {async detect(source){
      const w=source.videoWidth||source.naturalWidth||source.width,h=source.videoHeight||source.naturalHeight||source.height;
      if(!w||!h)return [];
      const scale=Math.min(1,1440/Math.max(w,h)),cw=Math.max(1,Math.round(w*scale)),ch=Math.max(1,Math.round(h*scale));
      if(canvas.width!==cw)canvas.width=cw;if(canvas.height!==ch)canvas.height=ch;
      ctx.drawImage(source,0,0,cw,ch);const rgba=ctx.getImageData(0,0,cw,ch).data;
      const gray=new Uint8Array(cw*ch);
      for(let j=0,k=0;j<gray.length;j++,k+=4)gray[j]=(rgba[k]*77+rgba[k+1]*150+rgba[k+2]*29)>>8;
      const votes=new Map();
      const vote=hit=>{if(!hit)return false;const n=(votes.get(hit)||0)+1;votes.set(hit,n);return n>=2};
      for(const f of [.50,.45,.55,.40,.60,.35,.65,.30,.70,.25,.75,.20,.80,.15,.85]){
        const y=Math.min(ch-1,Math.floor(ch*f)),x=Math.min(cw-1,Math.floor(cw*f));
        const horizontal=gray.subarray(y*cw,(y+1)*cw),vertical=new Uint8Array(ch);
        for(let j=0;j<ch;j++)vertical[j]=gray[j*cw+x];
        for(const line of [horizontal,vertical]){const hit=dpEANDecodeLine(line);if(vote(hit))return [{rawValue:hit}]}
      }
      return [];
    }};
  }
  async function dpCreateBarcodeDetector(){
    if(typeof window.BarcodeDetector==="function"){
      try{
        const supported=await window.BarcodeDetector.getSupportedFormats();
        const formats=["ean_13","ean_8","upc_a","upc_e"].filter(f=>supported.includes(f));
        if(formats.length)return new window.BarcodeDetector({formats});
      }catch(_){}
    }
    return dpEANLocalDetector();
  }

  let cameraStream = null;
  let scanTimer = null;
  let torchOn = false;
  try { torchOn = localStorage.getItem(STORAGE_TORCH) === "1"; } catch (_) {}
  let torchTrack = null;

  function stopScanner() {
    torchTrack = null;
    const torchBtn = document.getElementById("dp-torch");
    if (torchBtn) {
      torchBtn.style.display = "none";
      torchBtn.textContent = torchOn ? "🔦 Éteindre le flash" : "🔦 Allumer le flash";
    }
    if (scanTimer) { clearInterval(scanTimer); scanTimer = null; }
    if (cameraStream) {
      cameraStream.getTracks().forEach(t => t.stop());
      cameraStream = null;
    }
    const box = document.getElementById("dp-camera");
    if (box) box.style.display = "none";
  }

  async function scanPhoto(file) {
    const status=document.getElementById("dp-status");
    stopScanner();
    status.style.color="#687386";
    status.textContent="Analyse du code-barres sur la photo…";
    let bitmap=null,url=null;
    try {
      const detector=await dpCreateBarcodeDetector();
      let source,width,height;
      if(typeof createImageBitmap==="function")try{bitmap=await createImageBitmap(file)}catch(_){}
      if(bitmap){source=bitmap;width=bitmap.width;height=bitmap.height}
      else{
        url=URL.createObjectURL(file);
        const img=new Image();img.src=url;await img.decode();
        source=img;width=img.naturalWidth;height=img.naturalHeight;
      }
      if(!width||!height)throw new Error("Image illisible.");
      let hit=null;
      for(const variant of [{max:2400,crop:false},{max:1400,crop:false},{max:2000,crop:true}]){
        const sx=variant.crop?Math.floor(width*.08):0;
        const sy=variant.crop?Math.floor(height*.2):0;
        const sw=variant.crop?Math.floor(width*.84):width;
        const sh=variant.crop?Math.floor(height*.6):height;
        const scale=Math.min(1,variant.max/Math.max(sw,sh));
        const canvas=document.createElement("canvas");
        canvas.width=Math.max(1,Math.round(sw*scale));
        canvas.height=Math.max(1,Math.round(sh*scale));
        const ctx=canvas.getContext("2d");
        if(!ctx)throw new Error("Impossible de traiter l'image.");
        ctx.drawImage(source,sx,sy,sw,sh,0,0,canvas.width,canvas.height);
        const codes=await detector.detect(canvas);
        hit=codes.find(c=>/^\d{8,14}$/.test(c.rawValue||""));
        if(hit)break;
      }
      if(!hit){
        status.style.color="#b00020";
        status.textContent="⚠ Aucun code-barres lisible. Essayez une photo nette et bien éclairée.";
        return;
      }
      scanFeedback();stat("scan");
      document.getElementById("dp-ean").value=hit.rawValue;
      document.getElementById("dp-ean").dispatchEvent(new Event("input",{bubbles:true}));
      status.style.color="green";
      status.textContent="✓ Code-barres détecté sur la photo : "+hit.rawValue;
      await searchProduct();
    }catch(err){
      status.style.color="#b00020";
      status.textContent="⚠ Lecture de photo impossible : "+(err?.message||"image non reconnue");
    }finally{
      if(bitmap&&typeof bitmap.close==="function")bitmap.close();
      if(url)URL.revokeObjectURL(url);
    }
  }

  async function startScanner() {
    const status = document.getElementById("dp-status");
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Accès caméra indisponible dans ce navigateur.");
      }

      stopScanner();
      const detector = await dpCreateBarcodeDetector();
      cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } }, audio: false
      });

      torchTrack = cameraStream.getVideoTracks()[0] || null;
      const torchBtn = document.getElementById("dp-torch");
      if (torchTrack) {
        const caps = typeof torchTrack.getCapabilities === "function" ? torchTrack.getCapabilities() : {};
        if (caps.torch) {
          torchBtn.style.display = "block";
          if (torchOn) {
            try {
              await torchTrack.applyConstraints({advanced:[{torch:true}]});
              torchBtn.textContent = "🔦 Éteindre le flash";
            } catch (_) {
              torchOn = false;
              localStorage.setItem(STORAGE_TORCH, "0");
              torchBtn.textContent = "🔦 Allumer le flash";
            }
          }
          torchBtn.onclick = async () => {
            try {
              torchOn = !torchOn;
              await torchTrack.applyConstraints({advanced:[{torch:torchOn}]});
              localStorage.setItem(STORAGE_TORCH, torchOn ? "1" : "0");
              torchBtn.textContent = torchOn ? "🔦 Éteindre le flash" : "🔦 Allumer le flash";
            } catch (_) {
              torchOn = false;
              localStorage.setItem(STORAGE_TORCH, "0");
              torchBtn.textContent = "🔦 Flash indisponible";
              torchBtn.disabled = true;
            }
          };
        }
      }

      const video = document.getElementById("dp-video");
      document.getElementById("dp-camera").style.display = "block";
      video.setAttribute("playsinline","");
      video.setAttribute("webkit-playsinline","");
      video.muted=true;
      video.srcObject = cameraStream;
      await video.play();
      status.style.color = "#687386";
      status.textContent = "Présentez le code-barres devant la caméra…";

      let busy = false;
      scanTimer = setInterval(async () => {
        if (busy || video.readyState < 2) return;
        busy = true;
        try {
          const codes = await detector.detect(video);
          const hit = codes.find(c => /^\d{8,14}$/.test(c.rawValue || ""));
          if (hit) {
            scanFeedback();
            stat("scan");
            document.getElementById("dp-ean").value = hit.rawValue;
            document.getElementById("dp-ean").dispatchEvent(new Event("input", {bubbles:true}));
            stopScanner();
            status.textContent = "✓ Code-barres détecté : " + hit.rawValue;
            status.style.color = "green";
            await searchProduct();
          }
        } catch (_) {
          // Une image non lisible est normale pendant le scan.
        } finally { busy = false; }
      }, 350);
    } catch (err) {
      stopScanner();
      status.style.color = "#b00020";
      status.textContent = "⚠ " + err.message;
    }
  }

  function calculate() {
    if (!product) return;
    const base = Number(product.purchasePrice);
    const vat = Number(product.vatPct) || 0;
    const pct = Number(document.getElementById("dp-margin").value) || 0;
    const proposed = base * (1 + vat / 100) * (1 + pct / 100);
    const mode = getSettings().rounding;
    let finalPrice = proposed;
    if (mode !== "none" && Number.isFinite(proposed) && proposed >= 0) {
      finalPrice = Math.ceil((proposed * 100 - 1e-7) / 5) * 5 / 100;
    }
    document.getElementById("dp-salettc").textContent = euro(finalPrice);
    const info = document.getElementById("dp-rounded-info");
    info.style.display = mode !== "none" && finalPrice !== proposed ? "block" : "none";
    info.textContent = "Prix calculé : " + euro(proposed) + " • arrondi supérieur";
  }

  function formatDateFR(date) {
    return String(date.getDate()).padStart(2, "0") + "/" +
      String(date.getMonth() + 1).padStart(2, "0") + "/" + date.getFullYear();
  }

  function renderHistory() {
    const box = document.getElementById("dp-history");
    if (!box) return;
    let history = [];
    try { history = JSON.parse(localStorage.getItem(STORAGE_HISTORY) || "[]"); } catch (_) {}
    const count = document.getElementById("dp-history-count");
    if (count) count.textContent = "(" + history.length + "/100)";
    if (!history.length) {
      box.innerHTML = '<div style="color:#8a94a6;font-size:13px">Aucun produit pour le moment.</div>';
      return;
    }
    if (!getSettings().history) {
      box.innerHTML = '<div style="color:#8a94a6;font-size:13px">Historique désactivé.</div>';
      return;
    }
    const search = (document.getElementById("dp-history-search")?.value || "").trim().toLocaleLowerCase("fr-FR");
    const filtered = history.filter(h => (String(h.label || "") + " " + String(h.ean || "")).toLocaleLowerCase("fr-FR").includes(search));
    let historySite = ""; try { historySite = getSiteEan(); } catch (_) {}
    const showCash = cashSettings().enabled;
    box.innerHTML = filtered.length ? filtered.map(h =>
      '<div data-ean="' + escapeHtml(h.ean) + '" style="padding:6px 0;border-bottom:1px solid #eee;font-size:13px;cursor:pointer">' +
      '<div style="display:flex;justify-content:space-between;gap:8px"><div style="font-weight:bold">' + escapeHtml(h.label) + '</div>' +
      '<button data-delete-ean="' + escapeHtml(h.ean) + '" title="Supprimer" style="border:0;background:none;color:#8a94a6;font-size:16px;cursor:pointer">✕</button></div>' +
      '<div style="color:#687386">' + escapeHtml(h.ean) + ' • Proposé : <b style="color:#172033">' + escapeHtml(h.price) + '</b>' + (showCash ? ' • Caisse : <b style="color:#172033">' + escapeHtml(historySite && h.cashSite === historySite && h.cashPrice != null ? euro(h.cashPrice) : "—") + '</b>' : '') + '</div>' +
      (h.dlcDate ? '<div style="margin-top:2px;color:' + (h.dlcOk ? '#167332' : '#b00020') + '">' +
        (h.dlcOk ? '✓' : '✕') + ' DLC ' + escapeHtml(h.dlcDate) + ' — ' + (h.dlcOk ? 'Conforme' : 'Non conforme') + '</div>' : '') +
      '</div>'
    ).join("") : '<div style="color:#8a94a6;font-size:13px;padding:8px 0">Aucun résultat.</div>';
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
  }

  function deleteHistory(ean) {
    let history = [];
    try { history = JSON.parse(localStorage.getItem(STORAGE_HISTORY) || "[]"); } catch (_) {}
    history = history.filter(h => h.ean !== ean);
    localStorage.setItem(STORAGE_HISTORY, JSON.stringify(history));
    renderHistory();
  }

  function updateHistoryDlc(ean, dlcDate, dlcOk) {
    if (!getSettings().history) return;
    let history = [];
    try { history = JSON.parse(localStorage.getItem(STORAGE_HISTORY) || "[]"); } catch (_) {}
    const item = history.find(h => h.ean === ean);
    if (item) {
      item.dlcDate = dlcDate;
      item.dlcOk = dlcOk;
      localStorage.setItem(STORAGE_HISTORY, JSON.stringify(history));
      renderHistory();
    }
  }

  function updateHistoryCash(ctx, data) {
    if (!getSettings().history || !cashCurrent(ctx)) return;
    let history = [];
    try { history = JSON.parse(localStorage.getItem(STORAGE_HISTORY) || "[]"); } catch (_) {}
    const item = history.find(h => String(h.ean) === ctx.ean && (!h.site || h.site === ctx.site));
    if (!item) return;
    item.cashSite = ctx.site;
    item.cashPrice = data?.price?.price_ttc ?? null;
    localStorage.setItem(STORAGE_HISTORY, JSON.stringify(history));
    renderHistory();
  }

  function addHistory(ean) {
    if (!getSettings().history) return;
    let history = [];
    try { history = JSON.parse(localStorage.getItem(STORAGE_HISTORY) || "[]"); } catch (_) {}
    const price = document.getElementById("dp-salettc").textContent;
    let site = ""; try { site = getSiteEan(); } catch (_) {}
    const ctx = cashContext;
    const cashKnown = ctx && ctx.ean === String(ean) && ctx.site === site && ctx.data && cashCurrent(ctx);
    const previous = history.find(h => String(h.ean) === String(ean) && h.cashSite === site);
    history = history.filter(h => h.ean !== ean);
    const brand = product.brandDesc || product.brand || "";
    const historyLabel = (brand ? brand + " • " : "") + (product.label || "Produit");
    history.unshift({ean, label:historyLabel, price, site, ...(cashKnown ? {cashSite:site,cashPrice:ctx.data.price?.price_ttc ?? null} : previous ? {cashSite:site,cashPrice:previous.cashPrice ?? null} : {})});
    localStorage.setItem(STORAGE_HISTORY, JSON.stringify(history.slice(0, 100)));
    renderHistory();
  }

  function checkDlc() {
    if (!product) return;
    const dlcc = Number(product.dlcc);
    const input = document.getElementById("dp-dlc-date");
    const box = document.getElementById("dp-dlc-result");
    if (!Number.isFinite(dlcc) || dlcc < 0 || !input.value) {
      box.style.display = "none";
      return;
    }

    const today = new Date();
    const reception = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const match = input.value.trim().match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
    if (!match) {
      box.style.display = "block";
      box.style.background = "#fff4e5";
      box.style.color = "#8a5700";
      box.textContent = "Saisissez la date au format JJ/MM/AAAA ou JJMMAA.";
      return;
    }
    const d = Number(match[1]), m = Number(match[2]), y = Number(match[3]);
    const expiry = new Date(y, m - 1, d);
    if (expiry.getFullYear() !== y || expiry.getMonth() !== m - 1 || expiry.getDate() !== d) {
      box.style.display = "block";
      box.style.background = "#fff4e5";
      box.style.color = "#8a5700";
      box.textContent = "Date invalide.";
      return;
    }
    const days = Math.round((expiry - reception) / 86400000);

    box.style.display = "block";
    if (days >= dlcc) {
      updateHistoryDlc(document.getElementById("dp-ean").value.trim(), formatDateFR(expiry), true);
      box.style.background = "#e8f7ec";
      box.style.color = "#167332";
      box.textContent = "✓ CONFORME — " + days + " jour" + (days > 1 ? "s" : "") +
        " restant" + (days > 1 ? "s" : "") + " / minimum " + dlcc + " jour" + (dlcc > 1 ? "s" : "");
    } else {
      updateHistoryDlc(document.getElementById("dp-ean").value.trim(), formatDateFR(expiry), false);
      box.style.background = "#fdebec";
      box.style.color = "#b00020";
      box.textContent = "✕ NON CONFORME — " + days + " jour" + (Math.abs(days) > 1 ? "s" : "") +
        " restant" + (Math.abs(days) > 1 ? "s" : "") + " / minimum " + dlcc + " jour" + (dlcc > 1 ? "s" : "");
    }
  }

  async function authenticate() {
    const xsrf = getCookie("XSRF-TOKEN");
    diagnosticLog("Authentification demandée — XSRF " + (xsrf ? "présent" : "absent"));
    if (!xsrf) {
      diagnosticLog("Authentification interrompue — XSRF absent");
      throw new Error("Session Dynacad introuvable. Reconnectez-vous à Dynacad.");
    }
    diagnosticLog("POST /api/authenticate");
    const r = await fetch("/api/authenticate", {
      method:"POST", credentials:"include",
      headers:{"Content-Type":"application/json","x-xsrf-token":xsrf},
      body:"{}"
    });
    diagnosticLog("POST /api/authenticate → HTTP " + r.status);
    if (!r.ok) {
      const err = new Error("Authentification Dynacad refusée (" + r.status + ").");
      err.status = r.status;
      throw err;
    }
    const data = await r.json();
    diagnosticLog("Authentification " + (data.id_token ? "réussie — jeton reçu" : "réponse sans jeton"));
    if (!data.id_token) throw new Error("Aucun jeton Dynacad reçu.");
    return data.id_token;
  }

  async function openProductInDynacad() {
    if (!product?.ean) return;
    const ean = String(product.ean);
    stopScanner();
    const app = document.getElementById("dynaprix-app");
    if (app) app.style.display = "none";

    const findInput = () => document.querySelector('input[placeholder="Recherche EAN, libellé, etc..."]');

    const setSearchValue = input => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      if (setter) setter.call(input, ean); else input.value = ean;
      input.dispatchEvent(new InputEvent("input", {bubbles:true, inputType:"insertText", data:ean}));
      input.dispatchEvent(new Event("change", {bubbles:true}));
      input.focus();
    };

    const pressEnter = input => {
      input.dispatchEvent(new KeyboardEvent("keydown", {bubbles:true, cancelable:true, key:"Enter", code:"Enter", keyCode:13, which:13}));
      input.dispatchEvent(new KeyboardEvent("keypress", {bubbles:true, cancelable:true, key:"Enter", code:"Enter", keyCode:13, which:13}));
      input.dispatchEvent(new KeyboardEvent("keyup", {bubbles:true, cancelable:true, key:"Enter", code:"Enter", keyCode:13, which:13}));
    };

    // Grand écran : le champ de recherche est permanent et la recherche part avec Entrée.
    const desktopInput = findInput();
    const desktopValidate = document.querySelector("button.validate");
    if (desktopInput && !desktopValidate) {
      const clearIcon = desktopInput.closest("mat-form-field")?.querySelector('button[aria-label="Clear"]');
      if (clearIcon) clearIcon.click();
      setTimeout(() => {
        setSearchValue(desktopInput);
        setTimeout(() => pressEnter(desktopInput), 100);
      }, clearIcon ? 150 : 0);
      return;
    }

    // Mobile : la fenêtre de recherche peut déjà être ouverte.
    if (desktopInput && desktopValidate) {
      const clearBtn = document.querySelector("button.clear");
      if (clearBtn) clearBtn.click();
      setTimeout(() => {
        setSearchValue(desktopInput);
        pressEnter(desktopInput);
        setTimeout(() => {
          desktopInput.dispatchEvent(new Event("blur", {bubbles:true}));
          desktopValidate.click();
        }, 700);
      }, clearBtn ? 350 : 0);
      return;
    }

    // Mobile : ouvrir d'abord la recherche avec la loupe.
    const searchIcon = [...document.querySelectorAll("button.menu-button mat-icon")]
      .find(el => el.textContent.trim() === "search");
    const searchButton = searchIcon?.closest("button");
    if (!searchButton) {
      alert("Dyna Prix : recherche Dynacad introuvable.");
      return;
    }
    searchButton.click();

    let attempts = 0;
    const timer = setInterval(() => {
      attempts++;
      const input = findInput();
      const validate = document.querySelector("button.validate");
      const clearBtn = document.querySelector("button.clear");
      if (input && validate) {
        clearInterval(timer);
        if (clearBtn) clearBtn.click();
        setTimeout(() => {
          setSearchValue(input);
          pressEnter(input);
          setTimeout(() => {
            input.dispatchEvent(new Event("blur", {bubbles:true}));
            validate.click();
          }, 700);
        }, clearBtn ? 350 : 0);
      } else if (attempts >= 30) {
        clearInterval(timer);
        alert("Dyna Prix : fenêtre de recherche Dynacad introuvable.");
      }
    }, 100);
  }

  function displayDlcSection() {
    const dlcSection = document.getElementById("dp-dlc-section");
    if (!dlcSection || !product) return;
    const dlcc = Number(product.dlcc);
    const enabled = getSettings().dlcControl;
    if (enabled && Number.isFinite(dlcc) && dlcc >= 0) {
      document.getElementById("dp-dlcc").textContent = dlcc + " jour" + (dlcc > 1 ? "s" : "");
      const minDate = new Date();
      minDate.setHours(0,0,0,0);
      minDate.setDate(minDate.getDate() + dlcc);
      document.getElementById("dp-dlc-min").textContent = formatDateFR(minDate);
      dlcSection.style.display = "block";
    } else {
      dlcSection.style.display = "none";
    }
  }

  function fitProductLabel() {
    const label = document.getElementById("dp-label");
    if (!label || !label.clientWidth) return;
    const ctx = document.createElement("canvas").getContext("2d");
    const text = label.textContent || "";
    const width = label.clientWidth;
    let size = 18;
    // Mesurer la largeur réelle du texte, et pas seulement la hauteur du bloc.
    for (; size > 11; size--) {
      ctx.font = "bold " + size + "px Arial, sans-serif";
      if (ctx.measureText(text).width <= width - 2) break;
    }
    label.style.fontSize = size + "px";
    label.style.lineHeight = "1.2";
    // Si le titre reste trop long, conserver le texte entier sur plusieurs lignes.
  }


  // Prix caisse : séparé du calcul de prix et de la télémétrie.
  const CASH_URL="https://npgxpdcedhmouhduphte.supabase.co/functions/v1/dyna-cash";
  const CASH_SETTINGS="dynaprix|cash_settings";
  const cashEl=id=>document.getElementById(id);
  const cashTokenKey=site=>"dynaprix|cash_token|"+site;
  const cashIdKey=site=>"dynaprix|cash_id|"+site;
  const cashBtn='style="padding:9px 11px;background:white;border:1px solid #aeb9c9;border-radius:8px;font-weight:bold;cursor:pointer"';
  let cashContext=null;
  function cashSettings(){
    try{return {enabled:false,warn:30,old:90,...JSON.parse(localStorage.getItem(CASH_SETTINGS)||"{}")}}
    catch(_){return {enabled:false,warn:30,old:90}}
  }
  function cashInit(){
    const settings=cashSettings(), enabled=cashEl("dp-cash-enabled"), warn=cashEl("dp-cash-warn"), old=cashEl("dp-cash-old"), msg=cashEl("dp-cash-config-msg");
    enabled.checked=!!settings.enabled; warn.value=settings.warn; old.value=settings.old;
    cashEl("dp-cash-options").style.display=enabled.checked?"block":"none";
    const change=()=>{
      const a=Number(warn.value),b=Number(old.value);
      if(!Number.isInteger(a)||!Number.isInteger(b)||a<1||b<a||b>3650){
        msg.textContent="Les seuils doivent être des jours entiers, le second supérieur ou égal au premier.";
        const prev=cashSettings();warn.value=prev.warn;old.value=prev.old;
      }else msg.textContent="";
      localStorage.setItem(CASH_SETTINGS,JSON.stringify({enabled:enabled.checked,warn:Number(warn.value),old:Number(old.value)}));
      cashEl("dp-cash-options").style.display=enabled.checked?"block":"none";
      renderHistory();
      cashHide(); if(enabled.checked){cashLoad(cashEl("dp-ean").value.trim()); if(cashEl("dp-result").style.display==="block")calculate();}
    };
    [enabled,warn,old].forEach(el=>el.addEventListener("change",change));
    cashEl("dp-cash-forget").onclick=()=>{
      try{const site=getSiteEan();if(!confirm("Oublier l'association locale de ce terminal pour le magasin "+site+" ?"))return;
      localStorage.removeItem(cashTokenKey(site));localStorage.removeItem(cashIdKey(site));cashHide();cashLoad(cashEl("dp-ean").value.trim());msg.textContent="Association locale effacée. La révocation définitive se fait dans Dyna Stats.";}
      catch(e){msg.textContent=e.message}
    };
  }
  function cashPlace(){
    const box=cashEl("dp-cash"),target=cashEl("dp-result")?.style.display==="block"?cashEl("dp-cash-anchor"):cashEl("dp-cash-fallback");
    if(box&&target&&box.parentElement!==target)target.appendChild(box);
  }
  function cashHide(){cashContext=null;const box=cashEl("dp-cash");if(box){box.style.display="none";box.replaceChildren();}cashPlace();}
  function cashCurrent(ctx){try{return cashContext===ctx&&cashEl("dp-cash")?.isConnected&&getSiteEan()===ctx.site&&cashEl("dp-ean").value.trim()===ctx.ean&&cashSettings().enabled}catch(_){return false}}
  async function cashRequest(action,data){
    const ctrl=new AbortController(), timer=setTimeout(()=>ctrl.abort(),12000);
    try{
      const r=await fetch(CASH_URL,{method:"POST",headers:{"Content-Type":"application/json","apikey":STATS_KEY},body:JSON.stringify({action,...data}),signal:ctrl.signal,credentials:"omit",cache:"no-store"});
      const j=await r.json().catch(()=>null);
      if(!r.ok||!j){const err=Error(j?.message||"Service prix caisse indisponible");err.status=r.status;throw err;}
      return j;
    }finally{clearTimeout(timer)}
  }
  const cashDate=value=>new Date(value).toLocaleString("fr-FR");
  function cashSummary(right,sub="",action=""){
    return '<span class="dp-cash-row"><b>🧾 Prix caisse TTC</b><span style="display:flex;align-items:center;gap:8px">'+right+'<span class="dp-cash-arrow" aria-hidden="true">⌄</span></span></span>'+(sub?'<span class="dp-cash-row" style="margin-top:3px;font-size:11px;color:#687386">'+sub+'</span>':'')+(action?'<span style="display:block;margin-top:3px;font-size:12px;color:#1769e0;font-weight:bold">'+action+'</span>':'');
  }
  function cashBase(ctx,body,summary,open=false){
    if(!cashCurrent(ctx))return null;
    cashPlace();
    const box=cashEl("dp-cash");box.style.display="block";
    if(!body){box.innerHTML=summary;return box}
    box.innerHTML='<details id="dp-cash-details"'+(open?' open':'')+'><summary>'+summary+'</summary><div style="border-top:1px solid #d5dfec;margin-top:8px;padding-top:7px">'+body+'</div></details><div id="dp-cash-feedback" role="status" style="display:none;margin-top:5px;font-size:12px;color:#137d58"></div>';
    return box;
  }
  function cashError(ctx,error){
    if(!cashCurrent(ctx))return;
    if(error.status===401){localStorage.removeItem(cashTokenKey(ctx.site));localStorage.removeItem(cashIdKey(ctx.site));cashEnroll(ctx,"Association refusée ou révoquée. Saisissez le code du magasin.");return}
    cashBase(ctx,'<div style="color:#b00020;margin:7px 0">'+escapeHtml(error.message||"Erreur réseau")+'</div><button id="dp-cash-retry" '+cashBtn+'>Réessayer</button>',cashSummary('<span style="color:#b00020;font-weight:bold">Indisponible</span>','','Réessayer'));
    cashEl("dp-cash-retry").onclick=()=>cashLoad(ctx.ean,true);
  }
  function cashEnroll(ctx,message=""){
    if(!cashBase(ctx,'<p style="margin:7px 0">Associez ce terminal au magasin pour consulter et enregistrer les prix caisse.</p><form id="dp-cash-enroll"><input id="dp-cash-code" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Code magasin (8 caractères minimum)" required style="width:100%;box-sizing:border-box;padding:9px;margin:5px 0"><button '+cashBtn+'>Associer le terminal</button></form><div id="dp-cash-message" style="margin-top:6px;color:#b00020"></div>',cashSummary('<span style="font-size:12px;color:#687386">Non associé</span>','','Associer le terminal'),!!message))return;
    cashEl("dp-cash-message").textContent=message;
    cashEl("dp-cash-enroll").onsubmit=async ev=>{
      ev.preventDefault();if(!cashCurrent(ctx))return;
      const field=cashEl("dp-cash-code"), button=ev.currentTarget.querySelector("button"), code=field.value.trim();field.value="";button.disabled=true;
      try{
        const data=await cashRequest("enroll",{site_ean:ctx.site,code});
        localStorage.setItem(cashTokenKey(ctx.site),data.token);
        if(data.terminal_id)localStorage.setItem(cashIdKey(ctx.site),data.terminal_id);
        if(cashCurrent(ctx))cashLoad(ctx.ean,true);
      }catch(e){if(cashCurrent(ctx)){cashEl("dp-cash-message").textContent=e.message;button.disabled=false}}
    };
  }
  async function cashLoad(ean,force=false){
    ean=String(ean||"");if(!cashSettings().enabled||!/^\d{8,14}$/.test(ean))return;
    let site;try{site=getSiteEan()}catch(_){return}
    cashPlace();
    if(!force&&cashContext?.ean===ean&&cashContext.site===site)return;
    const ctx={ean,site,data:null};cashContext=ctx;
    const token=localStorage.getItem(cashTokenKey(site));
    if(!token){cashEnroll(ctx);return}
    cashBase(ctx,"",'<span class="dp-cash-row"><b>🧾 Prix caisse TTC</b><span style="color:#687386">Chargement…</span></span>');
    try{const data=await cashRequest("get",{site_ean:site,ean,token});if(cashCurrent(ctx))cashRender(ctx,data)}
    catch(e){cashError(ctx,e)}
  }

  // Graphique en escalier, basé sur les changements réellement enregistrés.
  function cashChartModel(rows,period,now=Date.now()){
    const points=rows.map(r=>({t:Date.parse(r.registered_at),v:Number(r.price_ttc)})).filter(p=>Number.isFinite(p.t)&&Number.isFinite(p.v)&&p.t<=now).sort((a,b)=>a.t-b.t);
    if(!points.length)return null;
    const cutoff=new Date(now);
    if(period!=="all"){
      const day=cutoff.getDate();cutoff.setDate(1);cutoff.setMonth(cutoff.getMonth()-Number(period));
      const last=new Date(cutoff.getFullYear(),cutoff.getMonth()+1,0).getDate();cutoff.setDate(Math.min(day,last));
    }
    const start=period==="all"?points[0].t:Math.max(points[0].t,cutoff.getTime());
    const previous=points.filter(p=>p.t<=start).at(-1);
    const visible=[...(previous?[{t:start,v:previous.v}]:[]),...points.filter(p=>p.t>start)];
    const last=visible.at(-1);if(!last)return null;
    const values=visible.map(p=>p.v),min=values.reduce((a,b)=>Math.min(a,b)),max=values.reduce((a,b)=>Math.max(a,b));
    return {start,end:now,points:visible,min,max,current:last.v};
  }
  function cashDrawChart(box,rows,period){
    const model=cashChartModel(rows,period);
    if(!model){box.textContent="Aucun prix enregistré pour cette période.";return}
    const {start,end,points,min,max,current}=model;
    const pad=Math.max((max-min)*.12,.025),lo=Math.max(0,min-pad),hi=max+pad;
    const x=t=>44+264*(t-start)/Math.max(1,end-start),y=v=>12+100*(hi-v)/(hi-lo);
    const n=v=>Number(v).toFixed(2);
    let path="M"+n(x(points[0].t))+" "+n(y(points[0].v));
    for(const p of points.slice(1))path+=" H"+n(x(p.t))+" V"+n(y(p.v));
    path+=" H"+n(x(end));
    const date=t=>new Date(t).toLocaleDateString("fr-FR",{day:"2-digit",month:"2-digit",year:"2-digit"});
    let grid="";
    for(let i=0;i<4;i++){const value=hi-(hi-lo)*i/3,yy=y(value);grid+='<line x1="44" x2="308" y1="'+n(yy)+'" y2="'+n(yy)+'" stroke="#d7e0ec"/><text x="40" y="'+n(yy+3)+'" text-anchor="end" font-size="9" fill="#687386">'+escapeHtml(value.toFixed(2).replace(".",","))+' €</text>'}
    const middle=end-start>86400000*45?'<text x="176" y="130" text-anchor="middle" font-size="9" fill="#687386">'+escapeHtml(date((start+end)/2))+'</text>':"";
    box.innerHTML='<svg viewBox="0 0 320 140" style="display:block;width:100%;height:auto;max-height:160px" role="img" aria-label="Évolution du prix caisse">'+grid+'<path d="'+path+'" stroke="#1769e0" stroke-width="2.3" stroke-linejoin="round" fill="none"/><circle cx="'+n(x(end))+'" cy="'+n(y(current))+'" r="3.5" fill="#1769e0"/><text x="44" y="130" font-size="9" fill="#687386">'+escapeHtml(date(start))+'</text>'+middle+'<text x="308" y="130" text-anchor="end" font-size="9" fill="#687386">'+escapeHtml(date(end))+'</text></svg><div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));text-align:center;gap:4px;font-size:12px;margin:2px 0 7px">'+[["Minimum",min],["Maximum",max],["Actuel",current]].map(([label,v])=>'<div style="background:white;border-radius:6px;padding:5px 2px"><small style="color:#687386">'+label+'</small><br><b>'+escapeHtml(euro(v))+'</b></div>').join("")+'</div>';
  }
  function cashMountHistory(ctx){
    const details=cashEl("dp-cash-history"),period=cashEl("dp-cash-period"),chart=cashEl("dp-cash-chart");
    if(!details||!period||!chart)return;
    let rows=null,busy=false;
    const current=()=>cashCurrent(ctx)&&details.isConnected&&cashEl("dp-cash-history")===details;
    async function load(){
      if(busy||rows||!details.open||!current())return;
      busy=true;chart.textContent="Chargement de l’historique…";
      try{
        const all=[];let before=null;
        for(;;){
          if(!current())return;
          const page=await cashRequest("history_page",{site_ean:ctx.site,ean:ctx.ean,token:localStorage.getItem(cashTokenKey(ctx.site)),...(before?{before}:{})});
          if(!current())return;
          if(!Array.isArray(page))throw Error("Historique invalide");
          all.push(...page);
          if(page.length<250)break;
          const next=page.at(-1)?.cursor;
          if(!next||next===before)throw Error("Pagination invalide");
          before=next;
        }
        rows=all;cashDrawChart(chart,rows,period.value);
        const title=details.querySelector("summary");title.textContent="Historique des prix ("+rows.length+")";
        const list=cashEl("dp-cash-history-list");
        if(list){list.innerHTML=rows.map(h=>'<div style="display:flex;justify-content:space-between;gap:6px;padding:5px;border-bottom:1px solid #ddd"><span>'+escapeHtml(cashDate(h.registered_at))+'</span><b>'+escapeHtml(euro(h.price_ttc))+'</b></div>').join("")}
      }catch(e){if(current()){chart.textContent="Historique indisponible : "+e.message+" ";const retry=document.createElement("button");retry.type="button";retry.textContent="Réessayer";retry.onclick=load;chart.appendChild(retry)}}finally{busy=false}
    }
    period.onchange=()=>{if(rows)cashDrawChart(chart,rows,period.value);else load()};
    details.addEventListener("toggle",load);
  }

  function cashRender(ctx,data){
    if(!cashCurrent(ctx))return;
    ctx.data=data;updateHistoryCash(ctx,data);const p=data.price, settings=cashSettings();
    const age=p?Math.max(0,Math.floor((Date.now()-new Date(p.verified_at).getTime())/86400000)):0;
    const status=age>=settings.old?"🔴 Vérification urgente":age>=settings.warn?"🟠 Vérification à prévoir":"🟢 Vérification récente";
    const history=(data.history||[]).map(h=>'<div style="display:flex;justify-content:space-between;gap:6px;padding:5px;border-bottom:1px solid #ddd"><span>'+escapeHtml(cashDate(h.registered_at))+'</span><b>'+escapeHtml(euro(h.price_ttc))+'</b></div>').join("");
    const dot=age>=settings.old?"🔴":age>=settings.warn?"🟠":"🟢";
    const color=age>=settings.old?"#b00020":age>=settings.warn?"#8a5700":"#137d58";
    const shortDate=p?new Date(p.verified_at).toLocaleDateString("fr-FR"):"";
    const summary=p?cashSummary('<b style="font-size:32px;line-height:1.05;font-weight:800;white-space:nowrap;color:'+color+'">'+escapeHtml(euro(p.price_ttc))+'</b>','<span style="color:'+color+'">'+dot+' Vérifié le '+escapeHtml(shortDate)+'</span>'):cashSummary('<span style="font-size:12px;color:#687386">Non renseigné</span>','','+ Saisir un prix caisse');
    const head=p?'<div>Enregistré le '+escapeHtml(cashDate(p.registered_at))+'</div><div>Vérifié le '+escapeHtml(cashDate(p.verified_at))+'</div><div style="margin:5px 0;color:'+color+'">'+status+' ('+age+' j)</div>':'<p style="margin:5px 0">Saisissez le prix réellement constaté en caisse.</p>';
    cashBase(ctx,head+(p?'<button id="dp-cash-verify" '+cashBtn+'>✓ Confirmer le prix caisse inchangé</button>':'')+'<form id="dp-cash-form" style="margin-top:9px"><label for="dp-cash-amount">'+(p?"Nouveau prix caisse":"Prix caisse TTC")+'</label><div style="display:flex;gap:7px;align-items:center;margin-top:5px"><input id="dp-cash-amount" inputmode="decimal" autocomplete="off" placeholder="0,00" required style="min-width:0;flex:1;padding:9px;border:1px solid #bbb;border-radius:8px;font-size:17px"><button '+cashBtn+'>'+(p?"Modifier":"Enregistrer")+'</button></div></form><div id="dp-cash-message" style="margin-top:7px"></div>'+(p?'<details id="dp-cash-history" style="margin-top:9px"><summary style="text-decoration:underline">Historique des prix ('+data.history.length+(data.history.length===100?'+':'')+')</summary><div style="margin:8px 0"><label style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px">Période <select id="dp-cash-period" style="padding:6px;border:1px solid #aeb9c9;border-radius:7px;background:white"><option value="6">6 mois</option><option value="12">1 an</option><option value="all">Tout</option></select></label><div id="dp-cash-chart" style="margin-top:7px"></div></div><div id="dp-cash-history-list" style="max-height:240px;overflow:auto">'+history+'</div></details>':''),summary);
    cashMountHistory(ctx);
    const msg=cashEl("dp-cash-message");
    const save=async(action,amount)=>{
      if(!cashCurrent(ctx))return;
      const buttons=cashEl("dp-cash").querySelectorAll("button");buttons.forEach(b=>b.disabled=true);msg.textContent="Enregistrement…";
      try{
        const j=await cashRequest(action,{site_ean:ctx.site,ean:ctx.ean,token:localStorage.getItem(cashTokenKey(ctx.site)),expected_verified_at:p?.verified_at??null,...(amount!==undefined?{price_ttc:amount}:{})});
        if(cashCurrent(ctx)){cashRender(ctx,j);const feedback=cashEl("dp-cash-feedback");if(feedback){feedback.textContent="✓ Enregistré sur le serveur.";feedback.style.display="block";setTimeout(()=>{if(feedback.isConnected)feedback.style.display="none"},2500)}}
      }catch(e){
        if(!cashCurrent(ctx))return;
        if(e.status===401){cashError(ctx,e);return}
        if(e.status===409){await cashLoad(ctx.ean,true);if(cashContext?.ean===ctx.ean&&cashContext?.site===ctx.site&&cashCurrent(cashContext)&&cashEl("dp-cash-message")){cashEl("dp-cash-details").open=true;cashEl("dp-cash-message").textContent="Prix modifié ailleurs. Vérifiez le nouveau prix avant de réessayer.";}return}
        msg.textContent=e.message;buttons.forEach(b=>b.disabled=false)
      }
    };
    cashEl("dp-cash-form").onsubmit=ev=>{
      ev.preventDefault();const amount=cashEl("dp-cash-amount").value.trim().replace(",",".");
      if(!/^\d{1,6}(\.\d{1,2})?$/.test(amount)){msg.textContent="Saisissez un prix positif ou nul avec deux décimales au maximum.";return}
      if(confirm("Enregistrer "+euro(amount)+" comme prix réellement constaté en caisse ?"))save("save",amount)
    };
    if(p){const button=cashEl("dp-cash-verify");button.style.marginTop="7px";button.onclick=()=>{if(confirm("Confirmer que le prix réellement constaté en caisse est toujours "+euro(p.price_ttc)+" ?"))save("verify")}}
  }

  function displayProduct(p, ean, token, restoredMargin) {
    product = p;
    document.getElementById("dp-margin").value = String(validMargin(restoredMargin) ? restoredMargin : defaultMargin());
    const brand = product.brandDesc || product.brand || "";
    document.getElementById("dp-label").textContent = (brand ? brand + " • " : "") + (product.label || "Produit");
    document.getElementById("dp-purchase").textContent = euro(product.purchasePrice);
    document.getElementById("dp-vat").textContent = (Number(product.vatPct) || 0).toLocaleString("fr-FR") + " %";
    showProductAnomalies();
    const photo = document.getElementById("dp-product-photo");
    photo.style.display = "none";
    photo.removeAttribute("src");
    photo.parentElement.querySelector("[data-photo-fallback]").style.display = "block";
    if (ean && token) loadSearchThumbnail(ean, photo, token);
    const dlcInput = document.getElementById("dp-dlc-date"), dlcResult = document.getElementById("dp-dlc-result");
    dlcInput.value = ""; dlcResult.style.display = "none";
    displayDlcSection();
    document.getElementById("dp-result").style.display = "block";
    fitProductLabel();
    cashLoad(ean);
    calculate(); stat("price_calculated"); addHistory(ean);
  }

  async function loadSearchThumbnail(ean, img, token) {
    try {
      const r = await fetch("/api/pictures/" + encodeURIComponent(ean) + "/quality/miniature", {
        credentials:"include",
        headers:{"Authorization":"Bearer " + token}
      });
      if (!r.ok) throw new Error("Miniature " + r.status);
      const pic = await r.json();
      if (!pic?.data) throw new Error("Miniature vide");
      img.src = "data:" + (pic.contentType || "image/jpeg") + ";base64," + pic.data;
      img.style.display = "block";
      const fallback = img.parentElement?.querySelector("[data-photo-fallback]");
      if (fallback) fallback.style.display = "none";
    } catch (_) {
      img.style.display = "none";
      const fallback = img.parentElement?.querySelector("[data-photo-fallback]");
      if (fallback) fallback.style.display = "flex";
    }
  }

  async function searchProduct(options = {}) {
    const status = document.getElementById("dp-status"), result = document.getElementById("dp-result"), results = document.getElementById("dp-search-results");
    const query = document.getElementById("dp-ean").value.trim(), isEan = /^\d{8,14}$/.test(query);
    status.style.color = "#687386"; status.style.fontWeight = "normal"; status.textContent = "Recherche en cours…"; result.style.display = "none"; results.style.display = "none";
    cashHide(); if(isEan)cashLoad(query);
    try {
      if (!query) throw new Error("Saisissez un EAN ou un libellé.");
      diagnosticLog("Recherche demandée — " + (isEan ? "EAN" : "libellé"));
      stat(isEan ? "search_ean" : "search_label");
      const token = await authenticate(), siteEan = getSiteEan();
      const payload = {
        siteEan, pageIndex:0, pageSize:isEan ? 10 : 20,
        sorts:[{property:"sectorDesc",direction:"asc"},{property:"departmentDesc",direction:"asc"},{property:"classGroupDesc",direction:"asc"},{property:"classDesc",direction:"asc"},{property:"subClassDesc",direction:"asc"},{property:"assortmentLevel",direction:"asc"},{property:"label",direction:"asc"}],
        filters:isEan ? {ean:[query]} : {}
      };
      if (!isEan) payload.queries = {labelAll:[query]};
      const r = await fetch("/api/products/search", {method:"POST",credentials:"include",headers:{"Content-Type":"application/json","Authorization":"Bearer "+token},body:JSON.stringify(payload)});
      diagnosticLog("POST /api/products/search → HTTP " + r.status);
      if (!r.ok) throw new Error("Recherche Dynacad impossible (" + r.status + ").");
      if (sessionStorage.getItem(STORAGE_RECOVERY)) {
        sessionStorage.removeItem(STORAGE_RECOVERY);
        const overlay = document.getElementById("dp-recovery-overlay");
        if (overlay) overlay.remove();
        diagnosticLog("Récupération terminée — recherche relancée avec succès");
      }
      const data = await r.json();
      if (!data.data?.length) { stat("search_empty"); throw new Error("Aucun produit trouvé."); }
      if (isEan) {
        displayProduct(data.data[0], query, token, options.restoredMargin); status.textContent = "✓ Produit trouvé"; status.style.color = "green"; return;
      }
      const list = [], seen = new Set();
      for (const p of data.data) { const key = String(p.ean || ""); if (key && !seen.has(key)) { seen.add(key); list.push(p); } }
      const total = Number(data.total) || list.length;
      let nextPage = 1;
      const renderResults = () => {
        results.innerHTML = list.map((p,i) => {
          const brand = p.brandDesc || p.brand || "";
          return '<div data-result-index="'+i+'" style="display:flex;align-items:center;gap:10px;padding:10px 12px;border-bottom:1px solid #eee;cursor:pointer">'+
            '<div style="width:64px;height:52px;flex:0 0 64px;border-radius:8px;background:#f3f5f8;overflow:hidden;display:flex;align-items:center;justify-content:center">'+
              '<img data-photo-ean="'+escapeHtml(p.ean||"")+'" alt="" style="display:block;width:100%;height:100%;object-fit:contain;background:#fff">'+
              '<div data-photo-fallback style="display:none;width:100%;height:100%;align-items:center;justify-content:center;color:#a0a8b5;font-size:22px">▧</div>'+
            '</div>'+
            '<div style="min-width:0;flex:1"><b>'+escapeHtml((brand ? brand+" • " : "")+(p.label||"Produit"))+'</b><br><small style="color:#687386">EAN '+escapeHtml(p.ean||"")+' • Prix d’achat HT '+escapeHtml(euro(p.purchasePrice))+'</small></div></div>';
        }).join("") + (nextPage * 20 < total ? '<button id="dp-load-more" type="button" style="width:100%;padding:12px;border:0;border-top:1px solid #ddd;background:#f3f6fa;color:#0050a4;font-weight:700;cursor:pointer">Afficher + de résultats</button>' : "");
        results.style.display = "block";
        results.querySelectorAll("img[data-photo-ean]").forEach(img => loadSearchThumbnail(img.dataset.photoEan, img, token));
        status.textContent = list.length + " produit" + (list.length > 1 ? "s" : "") + " affiché" + (list.length > 1 ? "s" : "") + (total > list.length ? " sur " + total : "") + " — choisissez un produit.";
      };
      renderResults();
      results.onclick = async ev => {
        const more = ev.target.closest("#dp-load-more");
        if (more) {
          more.disabled = true; more.textContent = "Chargement…";
          try {
            const morePayload = {...payload, pageIndex:nextPage, pageSize:20};
            const mr = await fetch("/api/products/search", {method:"POST",credentials:"include",headers:{"Content-Type":"application/json","Authorization":"Bearer "+token},body:JSON.stringify(morePayload)});
            if (!mr.ok) throw new Error("Recherche Dynacad impossible (" + mr.status + ").");
            const md = await mr.json();
            for (const p of (md.data || [])) { const key = String(p.ean || ""); if (key && !seen.has(key)) { seen.add(key); list.push(p); } }
            nextPage++;
            renderResults();
          } catch (err) {
            more.disabled = false; more.textContent = "Afficher + de résultats";
            status.textContent = "⚠ " + err.message; status.style.color = "#b00020";
          }
          return;
        }
        const row = ev.target.closest("[data-result-index]"); if (!row) return;
        const p = list[Number(row.dataset.resultIndex)]; if (!p) return;
        const input = document.getElementById("dp-ean"); input.value = String(p.ean || ""); input.dispatchEvent(new Event("input",{bubbles:true}));
        results.style.display = "none"; displayProduct(p, String(p.ean || ""), token);
        status.textContent = "✓ Produit sélectionné"; status.style.color = "green";
      };
    } catch (err) {
      diagnosticLog("Erreur — " + err.message);
      if (err.message !== "Aucun produit trouvé." && err.status !== 401) stat("search_error");
      if (err.status === 401) {
        let recovery = null;
        try { recovery = JSON.parse(sessionStorage.getItem(STORAGE_RECOVERY) || "null"); } catch (_) {}
        if (!recovery || recovery.query !== query || recovery.reloaded !== true) {
          sessionStorage.setItem(STORAGE_RECOVERY, JSON.stringify({query, reloaded:true, time:Date.now()}));
          status.textContent = "🔄 Session Dynacad expirée — renouvellement en cours…";
          status.style.color = "#1769e0";
          status.style.fontWeight = "700";
          diagnosticLog("401 — recherche mémorisée, rechargement automatique");
          setTimeout(() => location.reload(), 500);
          return;
        }
        sessionStorage.removeItem(STORAGE_RECOVERY);
        diagnosticLog("401 après récupération — arrêt pour éviter une boucle");
      }
      status.textContent = "⚠ " + err.message;
      status.style.color = "#b00020";
      status.style.fontWeight = err.message === "Aucun produit trouvé." ? "800" : "normal";
    }
  }

  // Safari / navigation SPA : le corps de page peut être remplacé après injection.
  addLauncher();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", addLauncher, {once:true});
  window.addEventListener("pageshow", addLauncher);
  const launcherObserver = new MutationObserver(() => {
    if (!document.getElementById("dynaprix-launcher")) addLauncher();
  });
  launcherObserver.observe(document.documentElement, {childList:true, subtree:true});
  try { if(sessionStorage.getItem(UPDATE_RESTORE_KEY)){setTimeout(()=>restoreUpdateState(),700)} } catch (_) {}
  try {
    const recovery = JSON.parse(sessionStorage.getItem(STORAGE_RECOVERY) || "null");
    if (recovery?.query && recovery.reloaded === true && Date.now() - Number(recovery.time || 0) < 120000) {
      setTimeout(() => openApp(), 700);
    }
  } catch (_) {}
})();
