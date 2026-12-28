/** Re-exports report loading from reportthebug-capture-core so existing imports keep working. */
export {
  EMBED_ID,
  EMBED_TYPE,
  detectFormat,
  extractEmbedded,
  readReportFile,
  readReportFile as loadReport,
  type LoadedReportFile,
  type ReportFormat,
} from 'reportthebug-capture-core';
