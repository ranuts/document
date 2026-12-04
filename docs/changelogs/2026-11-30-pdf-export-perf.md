# PDF export performance (2026-11-30)

Four product-side changes for canvas Save-as-PDF, aimed at Bug61268-scale
documents without raising every other save path:

1. **Ordinary PDF is not PDFA.** `x2t_helper` only sets `m_bIsPDFA` / format
   521 for `.pdfa`. Regular `.pdf` keeps format 513 and skips the A-path
   layout/validation work that dominated export time.
2. **Reuse fonts in a warm worker FS.** `fetchFonts` skips any face already
   present under `/working/fonts/` with a non-zero size, so a PDF export right
   after open does not re-fetch 4–25 MB of faces.
3. **Keep the x2t worker 90 s after idle** (was 30 s) so the open → PDF warm
   window still has those fonts in FS.
4. **Size-scaled PDF/PDFA product timeout** via `saveRequestTimeoutMs` (floor
   180 s, 50 ms/KB, ceiling 900 s). Other formats stay at 180 s.

The remaining wall is still **CDocumentRenderer layout** inside x2t itself —
these changes only remove avoidable overhead around it.
