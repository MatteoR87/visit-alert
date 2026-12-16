// I giri sul sito, solo in lettura (vedi README):
// - giroSito: la ricetta già prenotata, il suo appuntamento e le date nella zona del presidio (per anticipare);
// - anteprimaRicetta: la ricetta e le zone, per preparare una ricerca nuova;
// - cercaNuova: le date nelle zone scelte, con periodo e orario.
// Dopo la ricerca della ricetta, che la blocca, si chiama sempre lo sblocco, come fa il sito.
import { ErrorePrenota, InCoda, SessionePrenota, type OpzioniSessione } from "./prenota.js";

/** O prima visita, Z controllo, U urgente: come li manda il sito. */
export type Tipo = "O" | "Z" | "U";
export type DatiRicetta = { codiceFiscale: string; cifre: string; nre: string };
/** Presidio o agenda; per i presidi anche la sigla della provincia (es. "PV"), se il sito la dà. */
export type Luogo = { codice: string; descrizione: string; provincia?: string };
export type Appuntamento = {
  /** AAAAMMGGhhmmss, ora italiana. */
  data: string;
  prestazione: string;
  presidio: Luogo;
  agenda: Luogo;
  unita: string | null;
};
export type DataLibera = { data: string; presidio: Luogo; agenda: Luogo; unita: string | null };
/** Una zona del sito (provincia, o Milano città), come la restituisce pgpcitt_ricerca_zona più `codice`. */
export type Zona = Record<string, unknown> & { codice?: string; descrizione?: string };
export type EsitoSito = {
  /** null se la ricetta non ha (più) un appuntamento futuro. */
  appuntamento: Appuntamento | null;
  /** Tutte le date libere trovate nella zona, in ordine. */
  date: DataLibera[];
  tipo: Tipo;
  zona: Zona | null;
  /** Le disponibilità grezze, per prenotare una data trattenuta da questa ricerca. */
  proposte?: Proposte;
  /** Le zone del sito, se chieste (elencoZone) o lette per trovare la zona. */
  zoneSito?: Zona[];
};

/** Una fascia oraria in minuti dalla mezzanotte, estremi inclusi. */
export type Fascia = { da: number; a: number };

/** Filtri di una ricerca nuova. Date AAAAMMGG (incluse). */
export type Filtri = {
  zone: Zona[];
  dal: string | null;
  al: string | null;
  /** Le fasce orarie accettate; vuota = tutto il giorno. */
  fasce?: Fascia[];
  /** Prima versione (una sola fascia): si legge ancora con fasceDi. */
  oraDa?: number;
  oraA?: number;
  /** Le strutture accettate; assente o vuota = tutte. */
  presidi?: Luogo[];
};

export const GIORNO_INTERO: Fascia = { da: 0, a: 24 * 60 };

/** Le fasce di un filtro, anche se salvato dalla prima versione; vuota = tutto il giorno. */
export function fasceDi(f: Filtri): Fascia[] {
  if (f.fasce) return f.fasce;
  if (f.oraDa !== undefined && f.oraA !== undefined && !(f.oraDa <= 0 && f.oraA >= 24 * 60)) return [{ da: f.oraDa, a: f.oraA }];
  return [];
}

export type Anteprima = {
  prestazione: string;
  /** Il tipo dedotto dalla ricetta come fa il sito; null se il sito lo chiederebbe. */
  tipo: Tipo | null;
  /** L'appuntamento futuro, se la ricetta è già prenotata. */
  appuntamento: Appuntamento | null;
  zone: Zona[];
};

export type EsitoRicerca = {
  /** L'appuntamento futuro della ricetta, se è prenotata. */
  appuntamento: Appuntamento | null;
  /** Le date che rispettano i filtri, in ordine, da tutte le zone. */
  date: DataLibera[];
  /** Zone in cui la ricerca è fallita (le altre valgono comunque). */
  zoneInErrore: string[];
  /** Le disponibilità grezze, per prenotare una data trattenuta da questa ricerca. */
  proposte?: Proposte;
};

/**
 * Con tante zone un giro può durare minuti (5-15 s per zona). Le funzioni vivono al massimo 300 s: se venissero
 * interrotte a metà la ricetta resterebbe bloccata sul sito. Oltre la scadenza non si comincia un'altra zona e
 * si va allo sblocco; senza scadenza esplicita vale questa, dall'inizio del giro.
 */
export const SCADENZA_PREDEFINITA_MS = 230_000;

/** Errore da far vedere all'utente così com'è (dati sbagliati, ricetta non trovata…). */
export class ErroreUtente extends Error {}

const MESSAGGI: Record<string, string> = {
  "RICETTA.RICERCA.KO": "Ricetta non trovata: controlla il numero di ricetta (NRE)",
};

export type OpzioniGiro = OpzioniSessione & {
  /** Tipo già noto (salvato al primo giro o scelto dall'utente). */
  tipo?: Tipo | null;
  /** Zona già nota, per risparmiare una chiamata. */
  zona?: Zona | null;
  /** Le zone in cui cercare (scelte con /anticipa); senza, la zona del presidio dell'appuntamento. */
  zone?: Zona[] | null;
  /** Anche l'elenco delle zone del sito (per sceglierle). */
  elencoZone?: boolean;
  /** Oltre quest'ora (ms) non si cercano altre zone: vedi SCADENZA_PREDEFINITA_MS. */
  scadenza?: number;
  /** "Adesso", per i test. */
  ora?: Date;
};

// ---- date ----------------------------------------------------------------------------------------

const ROMA = "Europe/Rome";

function parti(ora: Date, conOra: boolean) {
  return Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: ROMA,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      ...(conOra ? { hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit" } : {}),
    })
      .formatToParts(ora)
      .map((x) => [x.type, x.value]),
  );
}

/** Data di oggi in Italia come AAAAMMGG. */
export function oggiRoma(ora = new Date()): string {
  const p = parti(ora, false);
  return `${p.year}${p.month}${p.day}`;
}

/** Adesso in Italia come AAAAMMGGhhmmss, confrontabile con le date del sito. */
export function adessoRoma(ora = new Date()): string {
  const p = parti(ora, true);
  return `${p.year}${p.month}${p.day}${p.hour}${p.minute}${p.second}`;
}

/** "AAAAMMGG" → mezzanotte italiana in ISO, come la serializza il sito (moment → Date → JSON). */
export function mezzanotteRomaIso(giorno: string | null | undefined): string | null {
  if (!giorno || giorno.length < 8) return null;
  const y = Number(giorno.slice(0, 4));
  const m = Number(giorno.slice(4, 6));
  const d = Number(giorno.slice(6, 8));
  const utc = Date.UTC(y, m - 1, d);
  const ore = Number(
    new Intl.DateTimeFormat("en-US", { timeZone: ROMA, hour: "numeric", hourCycle: "h23" }).format(new Date(utc)),
  );
  return new Date(utc - ore * 3_600_000).toISOString();
}

// ---- richieste -----------------------------------------------------------------------------------

export function normalizzaNre(nre: string) {
  return nre.replace(/[\s-]/g, "").toUpperCase();
}

function criteriRicetta(dati: DatiRicetta) {
  return {
    codiceFiscale: dati.codiceFiscale,
    iup: null,
    iurp: null,
    nre: dati.nre,
    rur: null,
    periodo: { dal: null, al: null },
    flagFlussoPostoInCoda: "N",
    flagIncludiNonPrenotabili: "N",
    codicePrestazione: "",
    categoriaPrestazione: "",
  };
}

/**
 * La ricetta come la rimanda il sito (Ricetta.newFrom): le date restano stringhe AAAAMMGG (Dates.newDate lascia
 * le stringhe come sono) e c'è `prestazioniPrenotate` (le prestazioni in stato 03), senza la quale la ricerca
 * non trova nulla o risponde ES0001 (provato il 25/11/2026).
 */
export function ricettaPerDisponibilita(ricetta: any) {
  return {
    ...ricetta,
    prestazioniPrenotate: (ricetta.prestazioni ?? []).filter((p: any) => p?.stato?.codice === "03"),
    appuntamentiUnificati: null,
  };
}

export type Vincoli = { dal: string; al: string | null; mattina: boolean; pomeriggio: boolean };

const sn = (b: boolean) => (b ? "S" : "N");
export function criteriDisponibilita(p: {
  codiceFiscale: string;
  zona: Zona;
  ricetta: any;
  tipo: Tipo;
  regimeErogazione: string | null;
  recapiti: { telefono: string | null; email: string | null };
  vincoli: Vincoli;
}) {
  return {
    codiceFiscale: p.codiceFiscale,
    zona: p.zona,
    ricetta: ricettaPerDisponibilita(p.ricetta),
    tipoPrestazione: p.tipo,
    presidi: [],
    aziende: [],
    recapiti: { telefono: p.recapiti.telefono, cellulare: null, email: p.recapiti.email },
    vincoliTemporali: {
      dal: `${p.vincoli.dal}000000`,
      al: p.vincoli.al ? `${p.vincoli.al}235959` : null,
      lunedi: "S",
      martedi: "S",
      mercoledi: "S",
      giovedi: "S",
      venerdi: "S",
      sabato: "S",
      domenica: "S",
      mattina: sn(p.vincoli.mattina),
      pomeriggio: sn(p.vincoli.pomeriggio),
    },
    caricaRequestRicercaAgende: "N",
    minDal: null,
    ats: null,
    tipoNegoziazione: null,
    regimeErogazione: p.regimeErogazione,
    risorsa: null,
    codiceProvincia: null,
    codiceComune: null,
    codiceStruttura: null,
    equipe: null,
    soggettoPagante: null,
  };
}

// ---- lettura delle risposte ----------------------------------------------------------------------

function luogo(x: any): Luogo {
  return { codice: String(x?.codice ?? ""), descrizione: String(x?.descrizioneEstesa ?? x?.descrizione ?? "") };
}

/** Un presidio con la sigla della sua provincia (puntoIndirizzo.localita.siglaProvincia), se il sito la dà. */
function presidio(x: any): Luogo {
  const l = luogo(x);
  const sigla = x?.puntoIndirizzo?.localita?.siglaProvincia;
  return sigla ? { ...l, provincia: String(sigla) } : l;
}

/** Il primo appuntamento futuro, non annullato, della ricetta. */
export function scegliAppuntamento(ricetta: any, adesso: string): any | null {
  const singoli: any[] = ricetta?.appuntamenti?.singoli ?? [];
  return (
    singoli
      .filter((a) => !a.annullatoIl && typeof a.data === "string" && a.data > adesso)
      .sort((a, b) => a.data.localeCompare(b.data))[0] ?? null
  );
}

export function appuntamentoSemplice(a: any): Appuntamento {
  return {
    data: a.data,
    prestazione: String(a.prestazione?.descrizione ?? ""),
    presidio: presidio(a.unitaErogante?.presidio),
    agenda: luogo(a.agenda),
    unita: a.unitaErogante?.descrizione ?? null,
  };
}

export function leggiDisponibilita(r: any): DataLibera[] {
  const viste = new Set<string>();
  const out: DataLibera[] = [];
  for (const d of r?.singole ?? []) {
    const a = d?.appuntamento;
    if (!a || typeof a.data !== "string") continue;
    const x: DataLibera = {
      data: a.data,
      presidio: presidio(a.unitaErogante?.presidio),
      agenda: luogo(a.agenda),
      unita: a.unitaErogante?.descrizione ?? null,
    };
    const k = chiaveData(x);
    if (viste.has(k)) continue;
    viste.add(k);
    out.push(x);
  }
  return out.sort((a, b) => a.data.localeCompare(b.data));
}

export function chiaveData(d: DataLibera) {
  return `${d.data}|${d.presidio.codice}|${d.agenda.codice}`;
}

/**
 * Le disponibilità grezze del sito per chiave (chiaveData), con il codice "richiesta". Ogni ricerca trattiene per
 * 5-15 minuti la sua prima data (provato il 25/11/2026): una ricerca subito dopo non la vede, ma la richiesta
 * della ricerca che l'ha trovata la può ancora prenotare.
 */
export type Proposte = Record<string, unknown>;

export function leggiProposte(r: any): Proposte {
  const out: Proposte = {};
  for (const d of r?.singole ?? []) {
    const a = d?.appuntamento;
    if (!a || typeof a.data !== "string" || !d.richiesta) continue;
    out[chiaveData({ data: a.data, presidio: presidio(a.unitaErogante?.presidio), agenda: luogo(a.agenda), unita: null })] = d;
  }
  return out;
}

/** Le proposte delle sole date indicate (per salvarne poche). */
export function proposteDi(p: Proposte, date: DataLibera[]): Proposte {
  return Object.fromEntries(date.map(chiaveData).filter((k) => k in p).map((k) => [k, p[k]]));
}

/** Le regole del sito per capire dalla ricetta se è prima visita o controllo; null se il sito lo chiederebbe. */
export function tipoDaRicetta(ricetta: any): Tipo | null {
  if (ricetta?.tipoPrestazione) return ricetta.tipoPrestazione as Tipo;
  if ((ricetta?.priorita ?? "P") === "U") return "U";
  for (const p of ricetta?.prestazioni ?? []) {
    const d = String(p?.descrizione ?? "").replace(/\s/g, "").toUpperCase();
    if (d.includes("(PRIMAVISITA)")) return "O";
    if (d.includes("(CONTROLLO)")) return "Z";
  }
  if (ricetta?.flagEsenzionePatologia === "S") return "Z";
  return null;
}

function prestazioneDi(ricetta: any): string {
  return (ricetta?.prestazioni ?? []).map((p: any) => String(p?.descrizione ?? "")).filter(Boolean).join(" + ");
}

// ---- sessione con la ricetta ---------------------------------------------------------------------

export type Sessione = {
  s: SessionePrenota;
  login: any;
  ricetta: any;
  /** Da mettere a true dopo una prenotazione riuscita: la ricetta è usata e NON va sbloccata (come fa il sito). */
  prenotata: boolean;
};

/** Accesso e ricetta; `lavoro` gira con la ricetta bloccata, che poi si sblocca (salvo dopo una prenotazione). */
export async function conRicetta<T>(dati: DatiRicetta, opz: OpzioniSessione, lavoro: (x: Sessione) => Promise<T>): Promise<T> {
  const s = new SessionePrenota({ timeoutMs: 40_000, ...opz });
  await s.apri();
  await s.parametri();
  let login: any;
  try {
    login = await s.accedi(dati.codiceFiscale, dati.cifre);
  } catch (e) {
    if (e instanceof ErrorePrenota)
      throw new ErroreUtente(`Accesso rifiutato dal sito (${e.codice}): controlla codice fiscale e cifre della tessera`);
    throw e;
  }
  const sessione: Sessione = { s, login, ricetta: null, prenotata: false };
  try {
    let rr: any;
    try {
      rr = await s.chiama("pgpcitt_ricerca_ricetta", criteriRicetta(dati));
    } catch (e) {
      if (e instanceof ErrorePrenota) throw new ErroreUtente(MESSAGGI[e.codice] ?? `Ricetta: errore del sito (${e.codice})`);
      throw e;
    }
    const ricetta = rr?.ricette?.[0];
    if (!ricetta) throw new ErroreUtente(MESSAGGI["RICETTA.RICERCA.KO"]);
    sessione.ricetta = ricetta;
    return await lavoro(sessione);
  } finally {
    if (!sessione.prenotata)
      await s
        .chiama("pgpcitt_sblocca_ricetta_elettronica", { codiceFiscale: dati.codiceFiscale, nre: dati.nre })
        .catch((e) => console.warn(JSON.stringify({ sblocco: (e as Error).message.slice(0, 120) })));
  }
}

export function recapiti(login: any) {
  const c = login?.cittadino ?? {};
  return { telefono: c.telefono ?? null, email: c.email ?? null };
}

async function zoneDelSito(s: SessionePrenota): Promise<Zona[]> {
  const zone = await s.chiama<any[]>("pgpcitt_ricerca_zona", {});
  return (zone ?? []).map((z) => ({ ...z, codice: `${z.codiceProvincia}${z.codiceComune}` }));
}

function zonaDi(zone: Zona[], appuntamento: any): Zona {
  const provincia = String(appuntamento?.unitaErogante?.presidio?.puntoIndirizzo?.localita?.codice ?? "").slice(0, 3);
  const z = zone.find((x) => x.codiceProvincia === provincia && x.codiceComune === "%");
  if (!z) throw new Error(`Zona della provincia ${provincia || "?"} non trovata`);
  return z;
}

// ---- anticipare un appuntamento ------------------------------------------------------------------

export async function giroSito(dati: DatiRicetta, opz: OpzioniGiro = {}): Promise<EsitoSito> {
  const inizio = Date.now();
  return conRicetta(dati, opz, async ({ s, login, ricetta }) => {
    const grezzo = scegliAppuntamento(ricetta, adessoRoma(opz.ora));
    if (!grezzo) return { appuntamento: null, date: [], tipo: opz.tipo ?? "O", zona: opz.zona ?? null };
    const appuntamento = appuntamentoSemplice(grezzo);

    const zoneSito = opz.elencoZone || !opz.zona ? await zoneDelSito(s) : undefined;
    const zona = opz.zona ?? zonaDi(zoneSito!, grezzo);
    // Le zone scelte con /anticipa, altrimenti quella del presidio dell'appuntamento.
    const doveCercare = opz.zone && opz.zone.length > 0 ? opz.zone : [zona];
    const scadenza = opz.scadenza ?? inizio + SCADENZA_PREDEFINITA_MS;
    let proposte: Proposte = {};
    const cerca = async (tipo: Tipo) => {
      const tutte: DataLibera[] = [];
      const p: Proposte = {};
      let fallite = 0;
      let ultimoErrore: unknown = null;
      for (const [i, z] of doveCercare.entries()) {
        if (i > 0 && Date.now() > scadenza) {
          console.warn(JSON.stringify({ giro: { saltate: doveCercare.length - i, motivo: "tempo" } }));
          break;
        }
        try {
          const r = await s.chiama(
            "pgpcitt_ricerca_disponibilita",
            criteriDisponibilita({
              codiceFiscale: dati.codiceFiscale,
              zona: z,
              ricetta,
              tipo,
              regimeErogazione: grezzo.regimeErogazione ?? null,
              recapiti: recapiti(login),
              vincoli: { dal: oggiRoma(opz.ora), al: null, mattina: true, pomeriggio: true },
            }),
          );
          tutte.push(...leggiDisponibilita(r));
          Object.assign(p, leggiProposte(r));
        } catch (e) {
          // Con più zone una che fallisce non ferma le altre; con una sola (o tutte fallite) è un errore.
          if (e instanceof InCoda || doveCercare.length === 1) throw e;
          fallite++;
          ultimoErrore = e;
          console.warn(JSON.stringify({ giro: { zona: z.codice, errore: (e as Error).message.slice(0, 120) } }));
        }
      }
      if (fallite === doveCercare.length) throw ultimoErrore;
      proposte = p;
      const viste = new Set<string>();
      return tutte
        .filter((d) => (viste.has(chiaveData(d)) ? false : (viste.add(chiaveData(d)), true)))
        .sort((a, b) => a.data.localeCompare(b.data));
    };

    let tipo = opz.tipo ?? tipoDaRicetta(ricetta);
    let date: DataLibera[];
    if (tipo) {
      date = await cerca(tipo);
    } else {
      // Il sito lo chiederebbe: si prova "prima visita" e si controlla che le date siano nella stessa agenda
      // dell'appuntamento; se no si prova "controllo".
      const stessaAgenda = (l: DataLibera[]) => l.some((d) => d.agenda.codice === appuntamento.agenda.codice);
      tipo = "O";
      date = await cerca("O");
      const proposteO = proposte;
      if (!stessaAgenda(date)) {
        const z = await cerca("Z");
        if (stessaAgenda(z)) {
          tipo = "Z";
          date = z;
        } else proposte = proposteO;
      }
    }
    return { appuntamento, date, tipo, zona, proposte, zoneSito };
  });
}

/**
 * Le date libere prima dell'appuntamento, nelle strutture scelte (codici presidio); senza scelta, nello
 * stesso presidio dell'appuntamento.
 */
export function dateAnticipate(
  appuntamento: Appuntamento,
  date: DataLibera[],
  presidi?: string[] | "tutte" | null,
): DataLibera[] {
  if (presidi === "tutte") return date.filter((d) => d.data < appuntamento.data);
  const ammessi = new Set(presidi && presidi.length > 0 ? presidi : [appuntamento.presidio.codice]);
  return date.filter((d) => ammessi.has(d.presidio.codice) && d.data < appuntamento.data);
}

/** Una struttura tra le date trovate: quante date ha e la prima. */
export type Struttura = { presidio: Luogo; date: number; prima: string };

/** Le strutture delle date, ordinate per prima data; `sempre` (es. quella dell'appuntamento) c'è anche senza date. */
export function strutture(date: DataLibera[], sempre: Luogo[] = []): Struttura[] {
  const m = new Map<string, Struttura>();
  for (const d of date) {
    const s = m.get(d.presidio.codice);
    if (s) {
      s.date++;
      if (d.data < s.prima) s.prima = d.data;
    } else m.set(d.presidio.codice, { presidio: d.presidio, date: 1, prima: d.data });
  }
  const fuori = [...m.values()].sort((a, b) => a.prima.localeCompare(b.prima));
  for (const p of sempre) if (!m.has(p.codice)) fuori.push({ presidio: p, date: 0, prima: "" });
  return fuori;
}

// ---- ricerca nuova -------------------------------------------------------------------------------

/** Ricetta e zone, per preparare una ricerca nuova (e controllare subito i dati). */
export async function anteprimaRicetta(dati: DatiRicetta, opz: OpzioniGiro = {}): Promise<Anteprima> {
  return conRicetta(dati, opz, async ({ s, ricetta }) => {
    const grezzo = scegliAppuntamento(ricetta, adessoRoma(opz.ora));
    return {
      prestazione: prestazioneDi(ricetta),
      tipo: tipoDaRicetta(ricetta),
      appuntamento: grezzo ? appuntamentoSemplice(grezzo) : null,
      zone: await zoneDelSito(s),
    };
  });
}

const minuti = (data: string) => Number(data.slice(8, 10)) * 60 + Number(data.slice(10, 12));
/** Il confine tra mattina e pomeriggio del sito non è documentato: si chiede largo e si filtra qui. */
const FINE_MATTINA = 14 * 60;
const INIZIO_POMERIGGIO = 12 * 60;

export function rispettaFiltri(d: DataLibera, f: Filtri, oggi: string): boolean {
  const giorno = d.data.slice(0, 8);
  if (giorno < oggi) return false;
  if (f.dal && giorno < f.dal) return false;
  if (f.al && giorno > f.al) return false;
  if (f.presidi && f.presidi.length > 0 && !f.presidi.some((p) => p.codice === d.presidio.codice)) return false;
  const fasce = fasceDi(f);
  if (fasce.length === 0) return true;
  const m = minuti(d.data);
  return fasce.some((x) => m >= x.da && m <= x.a);
}

/** Mattina e/o pomeriggio da chiedere al sito per coprire tutte le fasce. */
export function fasceSito(fasce: Fascia[]): { mattina: boolean; pomeriggio: boolean } {
  if (fasce.length === 0) return { mattina: true, pomeriggio: true };
  return {
    mattina: fasce.some((x) => x.da < FINE_MATTINA),
    pomeriggio: fasce.some((x) => x.a > INIZIO_POMERIGGIO),
  };
}

export async function cercaNuova(
  dati: DatiRicetta,
  tipo: Tipo,
  filtri: Filtri,
  opz: OpzioniSessione & { ora?: Date; scadenza?: number } = {},
): Promise<EsitoRicerca> {
  const scadenza = opz.scadenza ?? Date.now() + SCADENZA_PREDEFINITA_MS;
  return conRicetta(dati, opz, async ({ s, login, ricetta }) => {
    // Anche con la ricetta già prenotata si cerca: può servire una data migliore altrove. Chi chiama decide
    // cosa fare dell'appuntamento (il giro periodico si ferma se compare dopo l'avvio).
    const grezzo = scegliAppuntamento(ricetta, adessoRoma(opz.ora));
    const oggi = oggiRoma(opz.ora);
    const vincoli: Vincoli = {
      dal: filtri.dal && filtri.dal > oggi ? filtri.dal : oggi,
      al: filtri.al,
      ...fasceSito(fasceDi(filtri)),
    };
    const tutte: DataLibera[] = [];
    const proposte: Proposte = {};
    const zoneInErrore: string[] = [];
    let saltate = 0;
    for (const [i, zona] of filtri.zone.entries()) {
      if (i > 0 && Date.now() > scadenza) {
        // Senza tempo per le altre: le si segnala come non cercate e si va allo sblocco.
        saltate = filtri.zone.length - i;
        for (const z of filtri.zone.slice(i)) zoneInErrore.push(`${String(z.descrizione ?? z.codice)} (tempo)`);
        console.warn(JSON.stringify({ ricerca: { saltate, motivo: "tempo" } }));
        break;
      }
      try {
        const r = await s.chiama(
          "pgpcitt_ricerca_disponibilita",
          criteriDisponibilita({
            codiceFiscale: dati.codiceFiscale,
            zona,
            ricetta,
            tipo,
            regimeErogazione: grezzo?.regimeErogazione ?? null,
            recapiti: recapiti(login),
            vincoli,
          }),
        );
        tutte.push(...leggiDisponibilita(r));
        Object.assign(proposte, leggiProposte(r));
      } catch (e) {
        if (e instanceof InCoda) throw e;
        zoneInErrore.push(String(zona.descrizione ?? zona.codice));
        console.warn(JSON.stringify({ ricerca: { zona: zona.codice, errore: (e as Error).message.slice(0, 120) } }));
      }
    }
    // Fallite (o saltate dopo che quelle cercate erano fallite) tutte: nessun risultato valido.
    if (zoneInErrore.length === filtri.zone.length) throw new Error("La ricerca è fallita in tutte le zone");
    const viste = new Set<string>();
    const date = tutte
      .filter((d) => rispettaFiltri(d, filtri, oggi))
      .filter((d) => (viste.has(chiaveData(d)) ? false : (viste.add(chiaveData(d)), true)))
      .sort((a, b) => a.data.localeCompare(b.data) || a.presidio.descrizione.localeCompare(b.presidio.descrizione));
    return { appuntamento: grezzo ? appuntamentoSemplice(grezzo) : null, date, zoneInErrore, proposte };
  });
}
