// Settings, read from the function's secrets. Names match .env.example.

export interface Settings {
  waToken: string;
  waPhoneNumberId: string;
  waAppSecret: string;
  waVerifyToken: string;
  graphVersion: string;
  templateLang: string;
  templateFirst: string;
  templateFirstParams: string[];
  templateNudge1: string;
  templateNudge2: string;
  templateNudgeParams: string[];
  templateHandoff: string;
  botSecret: string;
  sheetWebappUrl: string;
  salesAlertNumber: string;
  claudeModel: string;
  claudeEffort: string;
  nudge1Hours: number;
  nudge2Hours: number;
  // Interior designer messaging
  templateDesignerProduct: string;
  templateDesignerCatalogue: string;
  templateDesignerFestival: string;
  designerAlertNumber: string;
  designerMonthlyCap: number;
  designerMinGapHours: number;
  designerBatchSize: number;
  productWindowDays: number;
}

export const DEFAULT_SETTINGS: Settings = {
  waToken: "",
  waPhoneNumberId: "",
  waAppSecret: "",
  waVerifyToken: "",
  graphVersion: "v24.0",
  templateLang: "en_US",
  templateFirst: "hello_world",
  templateFirstParams: [],
  templateNudge1: "",
  templateNudge2: "",
  templateNudgeParams: [],
  templateHandoff: "",
  botSecret: "",
  sheetWebappUrl: "",
  salesAlertNumber: "",
  claudeModel: "claude-opus-5-5",
  claudeEffort: "low",
  nudge1Hours: 24,
  nudge2Hours: 72,
  templateDesignerProduct: "",
  templateDesignerCatalogue: "",
  templateDesignerFestival: "",
  designerAlertNumber: "",
  designerMonthlyCap: 4,
  designerMinGapHours: 24,
  designerBatchSize: 40,
  productWindowDays: 14,
};

/** Secrets the bot cannot work without. /health reports any that are missing, by name only. */
export const REQUIRED_SECRETS = [
  "ANTHROPIC_API_KEY", "WA_TOKEN", "WA_PHONE_NUMBER_ID", "WA_APP_SECRET", "WA_VERIFY_TOKEN", "BOT_SECRET",
];

export function loadSettings(get: (name: string) => string | undefined): Settings {
  const text = (name: string, fallback: string) => (get(name) ?? "").trim() || fallback;
  const list = (name: string) => text(name, "").split(",").map((part) => part.trim()).filter(Boolean);
  const number = (name: string, fallback: number) => {
    const value = Number(text(name, ""));
    return Number.isFinite(value) && value > 0 ? value : fallback;
  };
  const d = DEFAULT_SETTINGS;
  return {
    waToken: text("WA_TOKEN", d.waToken),
    waPhoneNumberId: text("WA_PHONE_NUMBER_ID", d.waPhoneNumberId),
    waAppSecret: text("WA_APP_SECRET", d.waAppSecret),
    waVerifyToken: text("WA_VERIFY_TOKEN", d.waVerifyToken),
    graphVersion: text("GRAPH_VERSION", d.graphVersion),
    templateLang: text("WA_TEMPLATE_LANG", d.templateLang),
    templateFirst: text("WA_TEMPLATE_FIRST", d.templateFirst),
    templateFirstParams: list("WA_TEMPLATE_FIRST_PARAMS"),
    templateNudge1: text("WA_TEMPLATE_NUDGE1", d.templateNudge1),
    templateNudge2: text("WA_TEMPLATE_NUDGE2", d.templateNudge2),
    templateNudgeParams: list("WA_TEMPLATE_NUDGE_PARAMS"),
    templateHandoff: text("WA_TEMPLATE_HANDOFF", d.templateHandoff),
    botSecret: text("BOT_SECRET", d.botSecret),
    sheetWebappUrl: text("SHEET_WEBAPP_URL", d.sheetWebappUrl),
    salesAlertNumber: text("SALES_ALERT_NUMBER", d.salesAlertNumber).replace(/\D/g, ""),
    claudeModel: text("CLAUDE_MODEL", d.claudeModel),
    claudeEffort: text("CLAUDE_EFFORT", d.claudeEffort),
    nudge1Hours: number("NUDGE1_HOURS", d.nudge1Hours),
    nudge2Hours: number("NUDGE2_HOURS", d.nudge2Hours),
    templateDesignerProduct: text("WA_TEMPLATE_DESIGNER_PRODUCT", d.templateDesignerProduct),
    templateDesignerCatalogue: text("WA_TEMPLATE_DESIGNER_CATALOGUE", d.templateDesignerCatalogue),
    templateDesignerFestival: text("WA_TEMPLATE_DESIGNER_FESTIVAL", d.templateDesignerFestival),
    designerAlertNumber: text("DESIGNER_ALERT_NUMBER", d.designerAlertNumber).replace(/\D/g, ""),
    designerMonthlyCap: number("DESIGNER_MONTHLY_CAP", d.designerMonthlyCap),
    designerMinGapHours: number("DESIGNER_MIN_GAP_HOURS", d.designerMinGapHours),
    designerBatchSize: number("DESIGNER_BATCH_SIZE", d.designerBatchSize),
    productWindowDays: number("PRODUCT_WINDOW_DAYS", d.productWindowDays),
  };
}
