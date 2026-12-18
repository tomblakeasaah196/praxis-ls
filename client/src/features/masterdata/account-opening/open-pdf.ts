/**
 * Open a PDF the API renders in a new tab, where the browser's viewer prints it.
 *
 * The tab is opened BEFORE the request, inside the click: a window opened after
 * an `await` is a popup to most browsers and is blocked. If the browser refuses
 * the tab anyway, the file is downloaded instead, so the click never does nothing.
 */
export async function openPdf(load: () => Promise<string>, filename: string): Promise<void> {
  const tab = window.open("", "_blank");
  try {
    const url = await load();
    if (tab && !tab.closed) {
      tab.location.href = url;
    } else {
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
    // The tab has the bytes by now; the URL can go a minute later.
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    if (tab && !tab.closed) tab.close();
    throw e;
  }
}
