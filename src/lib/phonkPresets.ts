export interface BuiltInPhonkPreset {
  id: string;
  title: string;
  query: string;
}

export type Gta6PhonkCategory =
  | "Action & Montagem"
  | "Vice City Night Drive & Drift"
  | "Dark Aura (Lucia & Jason Edits)";

export interface Gta6PhonkTrack {
  id: string;
  number: number;
  title: string;
  category: Gta6PhonkCategory;
  searchQuery: string;
}

export const GTA6_PHONK_CATEGORIES: Gta6PhonkCategory[] = [
  "Action & Montagem",
  "Vice City Night Drive & Drift",
  "Dark Aura (Lucia & Jason Edits)",
];

export const GTA6_TRENDING_PHONK_PACK: Gta6PhonkTrack[] = [
  // Action & Montagem
  {
    id: "gta6_01_montagem_alquimia",
    number: 1,
    title: "MONTAGEM ALQUIMIA (Slowed) - h6itam, n7san7os",
    category: "Action & Montagem",
    searchQuery: "ytsearch1:MONTAGEM ALQUIMIA (Slowed) - h6itam, n7san7os official audio",
  },
  {
    id: "gta6_02_montagem_pegadora",
    number: 2,
    title: "MONTAGEM PEGADORA (Slowed) - Rubikdice, Chilx, WAA",
    category: "Action & Montagem",
    searchQuery: "ytsearch1:MONTAGEM PEGADORA (Slowed) - Rubikdice, Chilx, WAA official audio",
  },
  {
    id: "gta6_03_funk_mandala",
    number: 3,
    title: "FUNK MANDALA (Slowed) - Dj Samir, Zericxxn, Nulteex",
    category: "Action & Montagem",
    searchQuery: "ytsearch1:FUNK MANDALA (Slowed) - Dj Samir, Zericxxn, Nulteex official audio",
  },
  {
    id: "gta6_04_montagem_rugada",
    number: 4,
    title: "MONTAGEM RUGADA - cape, JXNDRO, Sayfalse",
    category: "Action & Montagem",
    searchQuery: "ytsearch1:MONTAGEM RUGADA - cape, JXNDRO, Sayfalse official audio",
  },
  {
    id: "gta6_05_funk_do_bounce",
    number: 5,
    title: "FUNK DO BOUNCE (Slowed) - Ariis",
    category: "Action & Montagem",
    searchQuery: "ytsearch1:FUNK DO BOUNCE (Slowed) - Ariis official audio",
  },

  // Vice City Night Drive & Drift
  {
    id: "gta6_06_flower_in_a_hurricane",
    number: 6,
    title: "FLOWER IN A HURRICANE (Phonk Remix) - EIGHTNOVA",
    category: "Vice City Night Drive & Drift",
    searchQuery: "ytsearch1:FLOWER IN A HURRICANE (Phonk Remix) - EIGHTNOVA official audio",
  },
  {
    id: "gta6_07_baila_lento",
    number: 7,
    title: "BAILA LENTO (Ultra Slowed) - GeniusSiraj",
    category: "Vice City Night Drive & Drift",
    searchQuery: "ytsearch1:BAILA LENTO (Ultra Slowed) - GeniusSiraj official audio",
  },
  {
    id: "gta6_08_sem_demora",
    number: 8,
    title: "SEM DEMORA (Slowed) - Dj Samir, MXXNAVRA",
    category: "Vice City Night Drive & Drift",
    searchQuery: "ytsearch1:SEM DEMORA (Slowed) - Dj Samir, MXXNAVRA official audio",
  },
  {
    id: "gta6_09_slay_slowed",
    number: 9,
    title: "SLAY! (Slowed) - Eternxlkz",
    category: "Vice City Night Drive & Drift",
    searchQuery: "ytsearch1:SLAY! (Slowed) - Eternxlkz official audio",
  },
  {
    id: "gta6_10_acelerada",
    number: 10,
    title: "ACELERADA - sma$her, MXZI",
    category: "Vice City Night Drive & Drift",
    searchQuery: "ytsearch1:ACELERADA - sma$her, MXZI official audio",
  },

  // Dark Aura (Lucia & Jason Edits)
  {
    id: "gta6_11_sente_mais",
    number: 11,
    title: "SENTE MAIS (Slowed) - Eternxlkz",
    category: "Dark Aura (Lucia & Jason Edits)",
    searchQuery: "ytsearch1:SENTE MAIS (Slowed) - Eternxlkz official audio",
  },
  {
    id: "gta6_12_revenge_funk",
    number: 12,
    title: "REVENGE FUNK (Slowed) - 1HXSX, Dj Caat",
    category: "Dark Aura (Lucia & Jason Edits)",
    searchQuery: "ytsearch1:REVENGE FUNK (Slowed) - 1HXSX, Dj Caat official audio",
  },
  {
    id: "gta6_13_montagem_zoro",
    number: 13,
    title: "MONTAGEM ZORO (Slowed) - WUYS, KIT",
    category: "Dark Aura (Lucia & Jason Edits)",
    searchQuery: "ytsearch1:MONTAGEM ZORO (Slowed) - WUYS, KIT official audio",
  },
  {
    id: "gta6_14_funk_power",
    number: 14,
    title: "FUNK POWER (Ultra Slowed) - yatashi",
    category: "Dark Aura (Lucia & Jason Edits)",
    searchQuery: "ytsearch1:FUNK POWER (Ultra Slowed) - yatashi official audio",
  },
  {
    id: "gta6_15_no_batidao",
    number: 15,
    title: "NO BATIDÃO (Slowed) - ZXKAI, slxughter",
    category: "Dark Aura (Lucia & Jason Edits)",
    searchQuery: "ytsearch1:NO BATIDÃO (Slowed) - ZXKAI, slxughter official audio",
  },
];

export const BUILT_IN_PHONK_PRESETS: BuiltInPhonkPreset[] = [
  {
    id: "montagem_elder_ultra_slowed",
    title: "MONTAGEM ELDER (Ultra Slowed)",
    query: "ytsearch1:MONTAGEM ELDER Ultra Slowed brazilian phonk",
  },
  {
    id: "brazilian_danca_phonk",
    title: "BRAZILIAN DANÇA PHONK",
    query: "ytsearch1:BRAZILIAN DANCA PHONK",
  },
  {
    id: "automotivo_bibi_fogosa",
    title: "AUTOMOTIVO BIBI FOGOSA",
    query: "ytsearch1:AUTOMOTIVO BIBI FOGOSA phonk",
  },
  {
    id: "slay_slowed_reverb",
    title: "SLAY! (Slowed + Reverb)",
    query: "ytsearch1:Eternxlkz SLAY Slowed Reverb phonk",
  },
  {
    id: "metamorphosis_dark_phonk",
    title: "METAMORPHOSIS (Dark Phonk)",
    query: "ytsearch1:INTERWORLD METAMORPHOSIS dark phonk",
  },
  {
    id: "rave_drift_phonk",
    title: "RAVE (Drift Phonk)",
    query: "ytsearch1:Dxrk RAVE drift phonk",
  },
  {
    id: "krush_funk_bass_boosted",
    title: "KRUSH FUNK (Bass Boosted)",
    query: "ytsearch1:KRUSH FUNK Bass Boosted",
  },
  {
    id: "mtg_quero_ver",
    title: "MTG QUERO VER",
    query: "ytsearch1:MTG QUERO VER funk phonk",
  },
  {
    id: "funk_do_bounce_slowed",
    title: "FUNK DO BOUNCE (Slowed)",
    query: "ytsearch1:FUNK DO BOUNCE Slowed phonk",
  },
  {
    id: "ghost_aggressive_drift",
    title: "GHOST! (Aggressive Drift)",
    query: "ytsearch1:phonk.me GHOST Aggressive Drift phonk",
  },
  {
    id: "midnight_tokyo_phonk",
    title: "MIDNIGHT TOKYO PHONK",
    query: "ytsearch1:MIDNIGHT TOKYO DRIFT PHONK",
  },
  {
    id: "shadow_cowbell_ultra_slowed",
    title: "SHADOW COWBELL (Ultra Slowed)",
    query: "ytsearch1:SHADOW COWBELL Ultra Slowed phonk",
  },
];

export function extractYoutubeIdLocal(raw: string): string | null {
  const m = String(raw || "").match(
    /(?:youtube\.com\/(?:watch\?.*?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i
  );
  return m ? m[1] : null;
}

function normalizeAsciiFold(raw: string): string {
  return String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function findMatchingSavedTrack<
  T extends { title: string; sourceUrl?: string; presetId?: string; id?: string }
>(queryOrTitle: string, tracks: T[], presetId?: string): T | null {
  if (presetId) {
    const byId = tracks.find(
      (t) => t.presetId === presetId || t.id === presetId
    );
    if (byId) return byId;
  }

  const clean = String(queryOrTitle || "").trim();
  if (!clean) return null;
  const ytId = extractYoutubeIdLocal(clean);

  const normalizeFull = (s: string) =>
    normalizeAsciiFold(s)
      .replace(/^ytsearch\d*:/i, "")
      .replace(/\bofficial\s+audio\b/gi, " ")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();

  const stripTags = (s: string) =>
    normalizeAsciiFold(s)
      .replace(/^ytsearch\d*:/i, "")
      .replace(/\bofficial\s+audio\b/gi, " ")
      .replace(/\([^)]*\)/g, " ")
      .replace(/\bbrazilian\s+phonk\b|\bphonk\b|\bfunk\b/gi, " ")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();

  const normFull = normalizeFull(clean);
  const normCore = stripTags(clean);
  const songOnlyBeforeDash = normalizeFull(clean.split(" - ")[0] || "");
  const songCoreBeforeDash = stripTags(clean.split(" - ")[0] || "");

  for (const track of tracks) {
    if (track.sourceUrl) {
      if (track.sourceUrl.trim().toLowerCase() === clean.toLowerCase()) return track;
      if (ytId && extractYoutubeIdLocal(track.sourceUrl) === ytId) return track;
    }
    if (!/^https?:\/\//i.test(clean)) {
      const trackNorm = normalizeFull(track.title);
      const trackCore = stripTags(track.title);
      if (normFull && (trackNorm === normFull || trackNorm.includes(normFull))) {
        return track;
      }
      if (
        songOnlyBeforeDash &&
        songOnlyBeforeDash.length >= 4 &&
        (trackNorm === songOnlyBeforeDash || trackNorm.includes(songOnlyBeforeDash))
      ) {
        return track;
      }
      if (
        normCore &&
        normCore.length >= 4 &&
        (trackCore === normCore || trackNorm.includes(normCore))
      ) {
        return track;
      }
      if (
        songCoreBeforeDash &&
        songCoreBeforeDash.length >= 4 &&
        (trackCore === songCoreBeforeDash || trackCore.includes(songCoreBeforeDash))
      ) {
        return track;
      }
    }
  }
  return null;
}
