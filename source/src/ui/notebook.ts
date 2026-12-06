/**
 * Thin compatibility shim: routes Notebook and shared notebook builders to the S3 four-tab module (ui/notebookV2.ts).
 */
export {
  NotebookV2 as Notebook,
  h,
  nbTitle,
  nbMore,
  nbSource,
  stripInGameDisclaimers,
  type NbMark,
  type NbItem,
  type NbPage,
  type NbCell,
  type NbChip,
  type NbGridPage,
  type NotebookTabId,
} from './notebookV2';
