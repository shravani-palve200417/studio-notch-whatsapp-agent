// Writes lead status back to the lead sheet (the Power Automate flow or Apps Script).

export interface Sheet {
  updateRow(row: string | null, fields: Record<string, string>): Promise<void>;
}

export class SheetClient implements Sheet {
  webappUrl: string;
  secret: string;

  constructor(webappUrl: string, secret: string) {
    this.webappUrl = webappUrl;
    this.secret = secret;
  }

  /**
   * Set cells in one row, keyed by column header. Failures are logged, never thrown:
   * a sheet hiccup must not stop a customer getting a reply.
   */
  async updateRow(row: string | null, fields: Record<string, string>): Promise<void> {
    if (!this.webappUrl || !row || Object.keys(fields).length === 0) return;
    try {
      const response = await fetch(this.webappUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret: this.secret, row, fields }),
        signal: AbortSignal.timeout(20_000),
      });
      if (response.status >= 400) {
        console.error(`Sheet update failed ${response.status}: ${(await response.text()).slice(0, 300)}`);
      }
    } catch (error) {
      console.error(`Sheet update failed: ${error}`);
    }
  }
}
