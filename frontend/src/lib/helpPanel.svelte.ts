// A way for anything on a page to open the Help sheet that the header's "?"
// (HelpButton) owns. HelpButton keeps its own open state; this is only the
// doorbell. A counter rather than a boolean so a second ring still registers
// after the sheet was closed, and so nothing can be left stuck "open".
// Assumes one mounted HelpButton: two at once would both open. On /table/* only
// TableTitleBar's is mounted (the layout's header is hidden there).
export const helpPanel = $state({ requests: 0 });

export function openHelp(): void {
	helpPanel.requests += 1;
}
