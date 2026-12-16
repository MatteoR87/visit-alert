// /anticipa: dopo il primo giro (o dopo una prenotazione, con "🔎 Cerca date migliori") il bot mostra le date
// prima dell'appuntamento e le strutture delle province scelte (all'inizio quella dell'appuntamento), tutte
// scelte (tutteStrutture: anche quelle che avranno date dopo):
//   "▫️/✅ struttura" (a:<id>:<presidio>) → togli/aggiungi (si passa a una scelta a mano);
//   "🏥 Tutte le strutture" (at:<id>) / "🏥 Solo la struttura dell'appuntamento" (am:<id>);
//   "📍 Cambia provincia" (az:<id>) → le zone del sito da accendere/spegnere (azz:<id>:<zona|tutte|nessuna>,
//     senza limite), "🔎 Cerca qui" (azok:<id>) → un giro nelle zone scelte e di nuovo le strutture;
//     "↩️ Indietro" (azx:<id>);
//   "✅ Avvia il controllo" (m:<id>) → il cron lo ripete; "✖️ Annulla" (mx:<id>) → dati cancellati.
// Finché non si tocca ✅ il controllo non è monitorato. Per tenere tutto com'è basta ✅ subito.
import type { Client } from "@libsql/client";
import { dateAnticipate, ErroreUtente, giroSito, strutture, type Zona } from "./controllo.js";
import {
  aggiornaControllo,
  cancellaControllo,
  leggiControlli,
  presidiDi,
  zoneDi,
  type ControlloAnticipa,
} from "./db.js";
import {
  descriviAppuntamento,
  descriviScelta,
  elencoDate,
  formatoData,
  MAX_STRUTTURE_MOSTRATE,
  nomeZona,
  tastieraPrenota,
  tastieraStrutture,
} from "./messaggi.js";
import { salvaProposte, type GiroSito } from "./monitor.js";
import { InCoda } from "./prenota.js";
import { html, type Tastiera, type Telegram } from "./telegram.js";

/** Oltre questo numero di zone si avvisa che ogni giro dura minuti (5-15 secondi per zona). */
const ZONE_TANTE = 5;

export type ContestoAnticipa = {
  db: Client;
  chiave: Buffer;
  tg: Pick<Telegram, "manda" | "modifica" | "rispondiPulsante">;
  giro?: GiroSito;
};

const nomiZone = (zone: Zona[]) => zone.map((z) => html(nomeZona(z))).join(", ") || "la provincia dell'appuntamento";

/** Testo e pulsanti della scelta delle strutture (con le date anticipate e i 📅 per prenotarle). */
export function schermataAnticipa(c: ControlloAnticipa): { testo: string; tastiera: Tastiera } {
  const k = c.contesto;
  if (k.zoneInScelta) return schermataZone(c);
  const scelta = presidiDi(k);
  const anticipate = dateAnticipate(k.appuntamento, k.dateZona ?? k.anticipate, scelta);
  // Le strutture con date, più quelle scelte (anche senza date, per poterle togliere).
  const elenco = strutture(k.dateZona ?? [], scelta === "tutte" ? [] : (k.presidi?.length ? k.presidi : [k.appuntamento.presidio]));
  const spuntate = scelta === "tutte" ? elenco.map((s) => s.presidio.codice) : scelta;
  const dove = descriviScelta(scelta, zoneDi(k));
  const righe = [
    `⏪ <b>Anticipare l'appuntamento</b> (controllo #${c.id})`,
    "",
    descriviAppuntamento(k.appuntamento),
    "",
    anticipate.length > 0
      ? `Date libere prima della tua ${dove} (${anticipate.length}):\n${elencoDate(anticipate, k.appuntamento)}`
      : `Per ora nessuna data libera prima della tua ${dove}.`,
    "",
    `📍 Province: ${nomiZone(zoneDi(k))}${zoneDi(k).length >= ZONE_TANTE ? ` (${zoneDi(k).length}: ogni giro dura un paio di minuti)` : ""}`,
    `🏥 <b>Strutture:</b> ${scelta === "tutte" ? "<b>tutte</b>, anche quelle che avranno date in futuro" : `${scelta.length} scelte`}. Sotto quelle che hanno date${elenco.length > MAX_STRUTTURE_MOSTRATE ? ` (le prime ${MAX_STRUTTURE_MOSTRATE})` : ""}: toccale per toglierle o aggiungerle. Per cercare in altre province: <b>📍 Cambia provincia</b>.`,
    `Quando va bene tocca <b>✅ Avvia il controllo</b>: da lì ricontrollo ogni 15 minuti di giorno (ogni ora di notte) e ti avviso quando si libera una data prima della tua.`,
    "Con 📅 prenoti subito una delle date qui sopra (ti chiedo conferma).",
  ];
  const tastiera: Tastiera = [
    ...tastieraPrenota(c.id, anticipate),
    ...tastieraStrutture(elenco, spuntate, (codice) => `a:${c.id}:${codice}`),
    [
      scelta === "tutte"
        ? { text: "🏥 Solo la struttura dell'appuntamento", callback_data: `am:${c.id}` }
        : { text: "🏥 Tutte le strutture", callback_data: `at:${c.id}` },
    ],
    [{ text: "📍 Cambia provincia", callback_data: `az:${c.id}` }],
    [{ text: "✅ Avvia il controllo", callback_data: `m:${c.id}` }],
    [{ text: "✖️ Annulla", callback_data: `mx:${c.id}` }],
  ];
  return { testo: righe.join("\n"), tastiera };
}

/** La scelta delle province (zone del sito). */
function schermataZone(c: ControlloAnticipa): { testo: string; tastiera: Tastiera } {
  const k = c.contesto;
  const scelte = k.zoneInScelta ?? [];
  const pulsanti = (k.zoneSito ?? []).map((z) => ({
    text: `${scelte.includes(String(z.codice)) ? "✅ " : ""}${nomeZona(z)}`,
    callback_data: `azz:${c.id}:${z.codice}`,
  }));
  const tastiera: Tastiera = [];
  for (let i = 0; i < pulsanti.length; i += 2) tastiera.push(pulsanti.slice(i, i + 2));
  const tutte = scelte.length === (k.zoneSito ?? []).length;
  tastiera.push([{ text: tutte ? "🔄 Nessuna" : "🗺 Tutta la Lombardia", callback_data: `azz:${c.id}:${tutte ? "nessuna" : "tutte"}` }]);
  tastiera.push([{ text: `🔎 Cerca qui (${scelte.length})`, callback_data: `azok:${c.id}` }]);
  tastiera.push([{ text: "↩️ Indietro", callback_data: `azx:${c.id}` }]);
  return {
    testo: [
      `⏪ <b>Anticipare l'appuntamento</b> (controllo #${c.id})`,
      "",
      descriviAppuntamento(k.appuntamento),
      "",
      `📍 <b>In quali province cerco?</b> Tocca le zone, anche tutte (Milano città e Milano provincia sono diverse), poi <b>🔎 Cerca qui</b>: cerco le date e ti mostro le strutture.`,
      scelte.length >= ZONE_TANTE
        ? `⏳ Con ${scelte.length} zone ogni giro dura un paio di minuti (5-15 secondi per zona) e a ogni giro il sito riceve una ricerca per zona.`
        : "",
    ]
      .filter((x) => x !== "")
      .join("\n"),
    tastiera,
  };
}

async function controlloDi(utenteId: string, id: number, ctx: ContestoAnticipa): Promise<ControlloAnticipa | null> {
  const c = (await leggiControlli(ctx.db, ctx.chiave, utenteId)).find((x) => x.id === id);
  return c && c.modalita === "anticipa" ? c : null;
}

async function salvaEMostra(c: ControlloAnticipa, chatId: string, messaggio: number, ctx: ContestoAnticipa) {
  await aggiornaControllo(ctx.db, ctx.chiave, c);
  const s = schermataAnticipa(c);
  await ctx.tg.modifica(chatId, messaggio, s.testo, s.tastiera);
}

/** "▫️/✅ struttura" (a:<id>:<presidio>): la sceglie o la toglie e aggiorna le date. */
export async function toccaStruttura(q: any, utenteId: string, ctx: ContestoAnticipa) {
  const [, n, codice] = String(q.data ?? "").split(":");
  const chatId = String(q.message?.chat?.id ?? "");
  const messaggio = Number(q.message?.message_id ?? 0);
  const c = await controlloDi(utenteId, Number(n), ctx);
  if (!c) return ctx.tg.rispondiPulsante(q.id, "Questo controllo non c'è più: rifai /anticipa");
  const k = c.contesto;
  const noti = strutture(k.dateZona ?? [], [k.appuntamento.presidio, ...(k.presidi ?? [])]).map((s) => s.presidio);
  // Con "tutte" si parte da quelle che hanno date (quelle mostrate): toccarne una la toglie.
  const prima = presidiDi(k);
  let scelte = prima === "tutte" ? strutture(k.dateZona ?? []).map((s) => s.presidio.codice) : prima;
  if (scelte.includes(codice)) {
    if (scelte.length === 1)
      return ctx.tg.rispondiPulsante(q.id, "È l'unica scelta: tocca prima un'altra struttura, oppure 🏥 Tutte le strutture o 📍 Cambia provincia");
    scelte = scelte.filter((x) => x !== codice);
  } else {
    scelte = [...scelte, codice];
  }
  const presidi = scelte.map((x) => noti.find((p) => p.codice === x)).filter((p): p is NonNullable<typeof p> => !!p);
  const anticipate = dateAnticipate(k.appuntamento, k.dateZona ?? k.anticipate, presidi.map((p) => p.codice));
  await ctx.tg.rispondiPulsante(q.id);
  await salvaEMostra({ ...c, contesto: { ...k, presidi, tutteStrutture: false, anticipate } }, chatId, messaggio, ctx);
}

/** "🏥 Tutte le strutture" (at:<id>) o "🏥 Solo la struttura dell'appuntamento" (am:<id>). */
export async function toccaTutte(q: any, utenteId: string, ctx: ContestoAnticipa) {
  const [azione, n] = String(q.data ?? "").split(":");
  const c = await controlloDi(utenteId, Number(n), ctx);
  if (!c) return ctx.tg.rispondiPulsante(q.id, "Questo controllo non c'è più: rifai /anticipa");
  const k =
    azione === "at"
      ? { ...c.contesto, tutteStrutture: true }
      : { ...c.contesto, tutteStrutture: false, presidi: [c.contesto.appuntamento.presidio] };
  const anticipate = dateAnticipate(k.appuntamento, k.dateZona ?? k.anticipate, presidiDi(k));
  await ctx.tg.rispondiPulsante(q.id);
  await salvaEMostra({ ...c, contesto: { ...k, anticipate } }, String(q.message?.chat?.id ?? ""), Number(q.message?.message_id ?? 0), ctx);
}

/**
 * "📍 Cambia provincia" (az:), una zona (azz:<id>:<zona>), "🔎 Cerca qui" (azok:), "↩️ Indietro" (azx:).
 */
export async function gestisciZone(q: any, utenteId: string, ctx: ContestoAnticipa) {
  const [azione, n, codice] = String(q.data ?? "").split(":");
  const chatId = String(q.message?.chat?.id ?? "");
  const messaggio = Number(q.message?.message_id ?? 0);
  const c = await controlloDi(utenteId, Number(n), ctx);
  if (!c) return ctx.tg.rispondiPulsante(q.id, "Questo controllo non c'è più: rifai /anticipa");
  const k = c.contesto;

  if (azione === "az") {
    if (!k.zoneSito || k.zoneSito.length === 0) {
      // Controllo senza l'elenco delle zone (per esempio di una versione precedente): lo si legge con un giro.
      await ctx.tg.rispondiPulsante(q.id, "Leggo le province dal sito…");
      const r = await giro(c, ctx, chatId, { elencoZone: true });
      if (!r) return;
      return salvaEMostra({ ...r, contesto: { ...r.contesto, zoneInScelta: zoneDi(r.contesto).map((z) => String(z.codice)) } }, chatId, messaggio, ctx);
    }
    await ctx.tg.rispondiPulsante(q.id);
    return salvaEMostra({ ...c, contesto: { ...k, zoneInScelta: zoneDi(k).map((z) => String(z.codice)) } }, chatId, messaggio, ctx);
  }
  if (azione === "azx") {
    await ctx.tg.rispondiPulsante(q.id);
    return salvaEMostra({ ...c, contesto: { ...k, zoneInScelta: undefined } }, chatId, messaggio, ctx);
  }
  if (!k.zoneInScelta) return ctx.tg.rispondiPulsante(q.id);
  if (azione === "azz") {
    let scelte = k.zoneInScelta;
    if (codice === "tutte") scelte = (k.zoneSito ?? []).map((z) => String(z.codice));
    else if (codice === "nessuna") scelte = [];
    else if (scelte.includes(codice)) scelte = scelte.filter((x) => x !== codice);
    else if ((k.zoneSito ?? []).some((z) => z.codice === codice)) scelte = [...scelte, codice];
    await ctx.tg.rispondiPulsante(q.id);
    return salvaEMostra({ ...c, contesto: { ...k, zoneInScelta: scelte } }, chatId, messaggio, ctx);
  }
  if (azione === "azok") {
    const zone = k.zoneInScelta.map((x) => (k.zoneSito ?? []).find((z) => z.codice === x)).filter((z): z is Zona => !!z);
    if (zone.length === 0) return ctx.tg.rispondiPulsante(q.id, "Scegli almeno una provincia");
    await ctx.tg.rispondiPulsante(q.id);
    await ctx.tg.modifica(
      chatId,
      messaggio,
      `⏳ Cerco le date in ${nomiZone(zone)} (5-15 secondi per zona${zone.length >= ZONE_TANTE ? ": un paio di minuti" : ""})…`,
    );
    const r = await giro({ ...c, contesto: { ...k, zone } }, ctx, chatId);
    if (!r) {
      // Rimane la scelta delle province, per riprovare.
      return salvaEMostra(c, chatId, messaggio, ctx);
    }
    // Con strutture scelte a mano restano solo quelle che hanno date nelle province nuove; se non ne resta
    // nessuna si passa a tutte le strutture (si possono poi togliere).
    const date = r.contesto.dateZona ?? [];
    const presidi = (r.contesto.presidi ?? []).filter((p) => date.some((d) => d.presidio.codice === p.codice));
    const tutteStrutture = r.contesto.tutteStrutture || presidi.length === 0;
    const k2 = { ...r.contesto, presidi, tutteStrutture, zoneInScelta: undefined };
    const anticipate = dateAnticipate(k2.appuntamento, date, presidiDi(k2));
    return salvaEMostra({ ...r, contesto: { ...k2, anticipate } }, chatId, messaggio, ctx);
  }
  await ctx.tg.rispondiPulsante(q.id);
}

/** Un giro per il controllo (nelle sue zone): aggiorna appuntamento, date, strutture; null se non è andato. */
async function giro(
  c: ControlloAnticipa,
  ctx: ContestoAnticipa,
  chatId: string,
  opz: { elencoZone?: boolean } = {},
): Promise<ControlloAnticipa | null> {
  let r;
  try {
    r = await (ctx.giro ?? giroSito)(c.dati, { tipo: c.tipo, zona: c.contesto.zona, zone: c.contesto.zone, elencoZone: opz.elencoZone ?? !c.contesto.zoneSito });
  } catch (e) {
    const testo =
      e instanceof ErroreUtente ? e.message : e instanceof InCoda ? "Il sito ha la sala d'attesa attiva, riprova tra qualche minuto." : "Il sito non ha risposto come previsto, riprova tra qualche minuto.";
    if (!(e instanceof ErroreUtente || e instanceof InCoda)) console.error(JSON.stringify({ anticipa: (e as Error).message.slice(0, 200) }));
    await ctx.tg.manda(chatId, `❌ ${html(testo)}`);
    return null;
  }
  if (!r.appuntamento) {
    await cancellaControllo(ctx.db, c.id);
    await ctx.tg.manda(chatId, "ℹ️ La ricetta non ha più un appuntamento futuro. Ho cancellato i dati del controllo.");
    return null;
  }
  const k = {
    ...c.contesto,
    appuntamento: r.appuntamento,
    zona: r.zona,
    dateZona: r.date,
    zoneSito: r.zoneSito ?? c.contesto.zoneSito,
  };
  const anticipate = dateAnticipate(r.appuntamento, r.date, presidiDi(k));
  return { ...c, tipo: r.tipo, contesto: { ...k, anticipate, proposte: salvaProposte(r.proposte, r.date) } };
}

/**
 * "🔎 Cerca date migliori" (ap:<id>) dopo una prenotazione: un giro adesso, poi la scelta delle strutture con le
 * date anticipate (e i 📅). Il cron parte solo con ✅ Avvia il controllo.
 */
export async function cercaMigliori(q: any, utenteId: string, ctx: ContestoAnticipa) {
  const [, n] = String(q.data ?? "").split(":");
  const chatId = String(q.message?.chat?.id ?? "");
  const c = await controlloDi(utenteId, Number(n), ctx);
  if (!c) return ctx.tg.rispondiPulsante(q.id, "Questo controllo non c'è più: usa /anticipa");
  await ctx.tg.rispondiPulsante(q.id);
  await ctx.tg.manda(chatId, `⏳ Cerco date prima del ${formatoData(c.contesto.appuntamento.data)}…`);
  const nuovo = await giro(c, ctx, chatId, { elencoZone: true });
  if (!nuovo) return;
  await aggiornaControllo(ctx.db, ctx.chiave, nuovo);
  const s = schermataAnticipa(nuovo);
  await ctx.tg.manda(chatId, s.testo, s.tastiera);
}
