# 0032 The general sign-up option is "Other site"

**Decided:** the pack with id `starter` is the general option for real customers, named "Other site (general rules)" / "Otro sitio (reglas generales)", with a customer-facing description (any plant, warehouse or other site; general site rules, confidentiality, a health question for guests, certificates of insurance for contractors). Its development-only wording is gone. The industry packs come first and the general one last, by rule (a test), not by file name.

- **The id stays `starter`.** Sites, tests, e2e tokens and account-log entries use it; the id is never shown to a customer.
- **No version bump.** The name and description are not copied to customers; what they receive (questions, agreements) is unchanged. A pack's version rises when its content does.
- **Short names.** A radio row on a 320px phone should hold the name on one line where it can; rows wrap and never overflow. A test caps names at 42 characters, the food plant's Spanish name ("Planta de alimentos, bebidas o suplementos"), which wraps. "Other site (general rules)" (26) and "Otro sitio (reglas generales)" (29) fit on one line.
- **Not decided here:** both packs are still "draft", and a production server offers only reviewed packs, so production sign-up offers none until the owner marks packs reviewed (a legal review of the agreements, if one is ever done, is optional and has not happened). Marking "Other site" reviewed is a separate, deliberate change.

**Note, December 9, 2026:** the name cap in the pack test is now 60 characters, not 42, because the warehouse pack's Spanish name ("Almacén, operador logístico (3PL) o planta de manufactura") is 57. Short names are still the aim. A longer name wraps onto a second line and never scrolls sideways; `apps/web/e2e/signup-packs.spec.ts` checks all three options at 320px.
