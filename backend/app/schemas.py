from datetime import date
from decimal import Decimal
from typing import Literal
from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Register(StrictModel):
    email: EmailStr
    password: str = Field(min_length=12, max_length=128)
    name: str = Field(min_length=2, max_length=100)
    locale: Literal["en", "hi"] = "en"


class Login(StrictModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class Versioned(StrictModel):
    expected_version: int = Field(ge=1)


class CashflowExplanation(Versioned):
    locale: Literal["en", "hi"] = "en"
    external_processing_accepted: Literal[True]


class AIExtractionRequest(Versioned):
    external_processing_accepted: Literal[True]


class Obligation(StrictModel):
    kind: Literal["formal", "supplier", "family", "other"]
    amount_paise: int = Field(gt=0, le=100000000, strict=True)
    frequency: Literal["monthly", "weekly", "daily"]
    due_date: date | None = None
    transaction_id: str | None = Field(default=None, max_length=100)

    def monthly_paise(self):
        from decimal import ROUND_HALF_UP
        periods = {"monthly": 12, "weekly": 52, "daily": 365}
        return int((Decimal(self.amount_paise * periods[self.frequency]) / 12).quantize(Decimal(1), rounding=ROUND_HALF_UP))


class Intake(StrictModel):
    debts: list[Obligation] = Field(default_factory=list, max_length=50)
    amount_paise: int = Field(ge=100000, le=500000000, strict=True)
    purpose: str = Field(min_length=3, max_length=200)
    business_type: str = Field(min_length=2, max_length=100)
    tenure_months: int = Field(ge=1, le=60, strict=True)
    obligations_paise: int = Field(ge=0, le=100000000, strict=True)
    annual_rate: Decimal = Field(ge=0, le=60, decimal_places=6)
    first_emi_date: date
    fee_paise: int = Field(ge=0, le=50000000, strict=True)
    fee_mode: Literal["separate", "deducted"] = "separate"

    @model_validator(mode="after")
    def valid_fee(self):
        if self.debts:
            refs = [d.transaction_id for d in self.debts if d.transaction_id]
            if len(refs) != len(set(refs)):
                raise ValueError("Each statement payment can match one obligation.")
            self.obligations_paise = sum(d.monthly_paise() for d in self.debts)
            if self.obligations_paise > 100000000:
                raise ValueError("Monthly obligations exceed the supported limit.")
        if self.fee_paise >= self.amount_paise:
            raise ValueError("Fee must be smaller than the principal.")
        return self


class ConfirmIntake(Versioned):
    values: Intake
    confirmed: Literal[True]


Scope = Literal["DOCUMENT_PROCESSING", "TRANSACTION_ANALYSIS", "REPAYMENT_FORECAST", "VOICE_PROCESSING", "AI_ASSISTANCE"]


class GrantConsent(Versioned):
    scopes: list[Scope] = Field(min_length=1, max_length=5)
    notice_version: Literal["v1", "v2"]
    accepted: Literal[True]

    @field_validator("scopes")
    @classmethod
    def unique_scopes(cls, value):
        return sorted(set(value))


Category = Literal["sales", "operating_credit", "inventory", "rent", "salary", "utilities", "operating_other",
                   "debt", "transfer", "reversal", "loan_proceeds", "household", "unknown"]


class TransactionRow(StrictModel):
    external_ref: str = Field(min_length=1, max_length=100)
    date: date
    description: str = Field(max_length=500)
    direction: Literal["CREDIT", "DEBIT"]
    amount_paise: int = Field(gt=0, le=10000000000, strict=True)
    balance_paise: int | None = Field(default=None, ge=-100000000000, le=100000000000, strict=True)
    category: Category
    source_page: int | None = Field(default=None, ge=1, le=30)
    source_row: int | None = Field(default=None, ge=1)
    correction_note: str = Field(default="", max_length=500)

    @field_validator("date")
    @classmethod
    def no_future_transactions(cls, value):
        if value > date.today():
            raise ValueError("Historical transactions cannot be future-dated.")
        return value


class SupportingDocumentDetails(Versioned):
    merchant_name: str = Field(min_length=2, max_length=80)
    business_name: str = Field(min_length=2, max_length=100)
    confirmed: Literal[True]


class ReviewDocument(Versioned):
    rows: list[TransactionRow] = Field(min_length=1, max_length=10000)
    confirmed: Literal[True]

    @model_validator(mode="after")
    def unique_rows(self):
        refs = [r.external_ref for r in self.rows]
        if len(set(refs)) != len(refs):
            raise ValueError("Duplicate transaction IDs in this review.")
        return self


class ConfirmData(Versioned):
    period_start: date
    period_end: date
    complete_history: Literal[True]
    reviewed_all_rows: Literal[True]

    @model_validator(mode="after")
    def period(self):
        if self.period_start > self.period_end or self.period_end > date.today():
            raise ValueError("Supply an ordered historical coverage period.")
        return self


class Commitment(StrictModel):
    date: date
    amount_paise: int = Field(gt=0, le=1000000000, strict=True)
    kind: Literal["existing_debt", "extra_expense", "extra_collection"]
    label: str = Field(min_length=1, max_length=100)


class ProjectionRequest(Versioned):
    as_of_date: date
    starting_balance_paise: int = Field(ge=-100000000000, le=100000000000, strict=True)
    horizon_days: int = Field(default=30, ge=30, le=180)
    obligations_confirmed: Literal[True]
    commitments: list[Commitment] = Field(default_factory=list, max_length=200)
    reserve_undated_monthly_obligations: bool = True
    lower_sales_percent: int = Field(default=20, ge=0, le=80)
    collection_delay_days: int = Field(default=7, ge=1, le=30)

    @model_validator(mode="after")
    def dates(self):
        if any(c.date <= self.as_of_date for c in self.commitments):
            raise ValueError("Upcoming commitments must follow the as-of date.")
        return self


class AffordabilityPreview(ProjectionRequest):
    amount_paise: int = Field(ge=100000, le=500000000, strict=True)
    tenure_months: int = Field(ge=1, le=60, strict=True)


class ScreenRequest(Versioned):
    policy_id: str
    projection_id: str | None = None


class ScreeningPreview(StrictModel):
    screening_report_id: str = Field(min_length=1, max_length=64)
    amount_paise: int = Field(ge=100000, le=500000000, strict=True)
    tenure_months: int = Field(ge=1, le=60, strict=True)


class OfferSelection(Versioned):
    policy_id: str = Field(min_length=1, max_length=64)
    offer_index: int = Field(ge=0, le=2)


class RepaymentForecastRequest(StrictModel):
    starting_balance_paise: int = Field(ge=-100000000000, le=100000000000, strict=True)
    as_of_date: date
    horizon_days: int = Field(default=90, ge=30, le=180)
    lower_sales_percent: int = Field(default=20, ge=0, le=80)


class CompleteRequest(Versioned):
    screening_report_id: str
    confirmed: Literal[True]


class ChatRequest(StrictModel):
    message: str = Field(min_length=1, max_length=2000)
    locale: Literal["en", "hi"] = "en"
    use_ai: bool = False
    policy_id: str | None = Field(default=None, max_length=100)


class ProposalConfirmation(Versioned):
    values: Intake
    transcript_reviewed: Literal[True]
    confirmed: Literal[True]


class SpeechRequest(StrictModel):
    text: str = Field(min_length=1, max_length=1500)
    locale: Literal["en", "hi"] = "en"


class AssistantChatRequest(StrictModel):
    message: str = Field(min_length=1, max_length=2000)
    locale: Literal["en", "hi"] = "en"
    external_processing_accepted: Literal[True]


class Rule(StrictModel):
    code: str = Field(pattern=r"^[A-Z][A-Z0-9_]{1,60}$")
    field: Literal["coverage", "history_days", "complete_months", "median_surplus_paise", "inflow_cv",
                   "positive_month_ratio", "unknown_volume_ratio", "max_shortfall_paise", "minimum_balance_paise",
                   "identity_proof_present", "business_proof_present", "merchant_name_match", "business_name_match"]
    operator: Literal["gte", "lte", "gt", "lt", "eq"]
    threshold: Decimal
    page: int = Field(ge=1)
    clause: str = Field(min_length=5, max_length=500)
    explanation_en: str = Field(min_length=5, max_length=500)
    explanation_hi: str = Field(min_length=5, max_length=500)


class PolicyInput(StrictModel):
    product: str = Field(min_length=2, max_length=100)
    version: str = Field(min_length=1, max_length=50)
    label: str = Field(min_length=2, max_length=100)
    kind: Literal["PLATFORM_CRITERIA", "BANK_POLICY"]
    source: str = Field(min_length=5, max_length=1000)
    valid_from: date
    valid_until: date
    pages: list[str] = Field(min_length=1, max_length=200)
    rules: list[Rule] = Field(min_length=1, max_length=100)
    reviewed: Literal[True]

    @model_validator(mode="after")
    def evidence(self):
        if self.valid_until < self.valid_from:
            raise ValueError("Policy validity dates are reversed.")
        if len(set(r.code for r in self.rules)) != len(self.rules):
            raise ValueError("Rule codes must be unique.")
        for rule in self.rules:
            if rule.page > len(self.pages) or rule.clause not in self.pages[rule.page - 1]:
                raise ValueError(f"Rule {rule.code} requires a verbatim clause on its cited page.")
        return self
