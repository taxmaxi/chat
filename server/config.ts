// Settings, read where they are used: the dev server loads .env first.

export const config = {
  /** The TaxMaxi whose books are read. */
  get taxmaxi() {
    return (process.env.TAXMAXI_URL || "https://www.taxmaxi.com").replace(/\/$/, "");
  },
  /** Where this app is open in the browser: TaxMaxi sends the user back here. */
  get self() {
    return (process.env.APP_URL || "http://localhost:5180").replace(/\/$/, "");
  },
  get coingecko() {
    return process.env.COINGECKO_API_KEY || "";
  },
  /** Empty turns the Helius tool off. */
  get helius() {
    if (process.env.HELIUS_RPC_URL) return process.env.HELIUS_RPC_URL;
    const key = process.env.HELIUS_API_KEY;
    return key ? `https://mainnet.helius-rpc.com/?api-key=${key}` : "";
  },
  /** The app's id at TaxMaxi. Empty: it registers itself. */
  get clientId() {
    return process.env.TAXMAXI_CLIENT_ID || "";
  },
  /** Connects the demo's TaxMaxi account, see the README. Empty: nobody can. */
  get demoKey() {
    return process.env.DEMO_KEY || "";
  },
  /** Questions a day: from one visitor to the demo, and from everyone together. */
  get perVisitor() {
    return Number(process.env.QUESTIONS_PER_VISITOR || 15);
  },
  /** From one visitor to their own books. */
  get perConnected() {
    return Number(process.env.QUESTIONS_PER_CONNECTED || 50);
  },
  get perDay() {
    return Number(process.env.QUESTIONS_PER_DAY || 300);
  },
  /** Dollars a day for Claude. */
  get dollarsPerDay() {
    return Number(process.env.DOLLARS_PER_DAY || 10);
  },
  /** Behind a proxy the visitor's address is the last one it wrote down. */
  get proxied() {
    return process.env.TRUST_PROXY === "1";
  },
  get store() {
    return process.env.STORE_PATH || ".data/store.json";
  },
};
