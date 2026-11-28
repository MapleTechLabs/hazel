import type { PageFixture } from "../page-fixture"
import { seedIntegrations } from "./settings-integrations"

/** `/hazel/settings/integrations/craft`: Craft is not connected, so its API key form shows. */
const fixture: PageFixture = { seed: seedIntegrations }

export default fixture
