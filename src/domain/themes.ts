/**
 * Industries that official industry codes cannot tell apart: a security company, a payments app and a game studio are all "software".
 * Biotech has its own codes. The others are lists of well-known listed companies, checked against the exchange directory on 2026-12-25.
 */
const list = (s: string) => s.split(" ");
export const THEMES: Record<string, { sic?: string[]; symbols?: string[] }> = {
  Biotech: { sic: ["SIC 2833", "SIC 2834", "SIC 2835", "SIC 2836", "SIC 8731"] },
  "AI infrastructure": {
    symbols: list(
      "NVDA AVGO AMD MRVL MU ARM TSM ALAB CRDO ANET CIEN COHR LITE AAOI FN CLS SMCI DELL HPE NTAP SNDK STX WDC PENG AMKR ORCL CRWV NBIS APLD IREN CIFR CORZ WULF HUT GLXY VRT ETN GEV NVT BE CEG VST TLN DLR EQIX",
    ),
  },
  Space: { symbols: list("RKLB ASTS LUNR PL RDW BKSY SPIR SPCE FLY VOYG KRMN MNTS SATL SIDU YSS GSAT VSAT GILT LMT NOC") },
  "Electric vehicles": { symbols: list("TSLA RIVN LCID NIO XPEV LI PSNY VFS WKHS HYLN CHPT EVGO BLNK QS SLDP SES ENVX MVST ALB LAC SQM") },
  Cybersecurity: { symbols: list("CRWD PANW FTNT ZS S OKTA NET CHKP TENB RPD QLYS VRNS RBRK SAIL NTSK GEN RDWR OSPN TLS ATEN AKAM FFIV BB") },
  Fintech: {
    symbols: list(
      "PYPL XYZ AFRM SOFI UPST TOST FOUR BILL HOOD COIN NU CHYM KLAR CRCL ETOR FIGR DAVE MQ PAYO FLYW RELY SEZL PGY NRDS LMND STNE PAGS XP MELI FISV FIS GPN JKHY WEX CPAY INTU V MA",
    ),
  },
};
/** Every way a chosen industry can match: a broad sector, an industry code or a listed name. */
export function industryMatch(chosen: string[]): { sectors: string[]; codes: string[]; symbols: string[] } {
  const themes = chosen.flatMap((c) => THEMES[c] ?? []);
  return { sectors: chosen.filter((c) => !THEMES[c]), codes: themes.flatMap((t) => t.sic ?? []), symbols: themes.flatMap((t) => t.symbols ?? []) };
}
export function inIndustry(chosen: string[], c: { symbol: string; sector: string | null; industry: string | null }): boolean {
  const m = industryMatch(chosen);
  return m.sectors.includes(c.sector ?? "") || m.codes.includes(c.industry ?? "") || m.symbols.includes(c.symbol);
}
