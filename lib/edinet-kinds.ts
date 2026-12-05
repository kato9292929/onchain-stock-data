/** Which documents each per-company kind reads, and how it answers (shared by its route and the company digest). */
import { buybackSummary } from "./edinet-buyback";
import { tobSummary } from "./edinet-tob";
import { esrSummary } from "./edinet-esr";
import { buybacksText, tenderOffersText, extraordinaryText } from "./edinet-text";

export const BUYBACKS_KIND = { summary: buybackSummary, text: buybacksText, path: "/api/edinet/buybacks", codes: ["220", "230"], windowDays: 180 };
export const TENDER_OFFERS_KIND = {
  summary: tobSummary,
  text: tenderOffersText,
  path: "/api/edinet/tender-offers",
  codes: ["240", "250", "260", "270", "280", "290", "300", "310", "320"],
  windowDays: 365,
  asSubject: true,
};
export const EXTRAORDINARY_KIND = { summary: esrSummary, text: extraordinaryText, path: "/api/edinet/extraordinary", codes: ["180", "190"], windowDays: 365, excludeFunds: true };
