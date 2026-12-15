import { Button, Card, Field, PageHeader, SegmentedControl } from "../../components/ui";
import { FONT_SCALE_MAX, FONT_SCALE_MIN, type Theme, useSettings } from "../../lib/settings";
import { BackgroundJobs } from "./BackgroundJobs";
import styles from "./SettingsPage.module.css";

export function SettingsPage() {
  const { settings, update, reset } = useSettings();

  return (
    <>
      <PageHeader
        title="Settings"
        description="Display preferences (saved in this browser) and background job health."
      />

      <div className={styles.stack}>
        <Card title="Appearance">
          <div className={styles.fields}>
            <Field label="Theme">
              <SegmentedControl<Theme>
                label="Theme"
                value={settings.theme}
                onChange={(theme) => update({ theme })}
                options={[
                  { value: "system", label: "System" },
                  { value: "light", label: "Light" },
                  { value: "dark", label: "Dark" }
                ]}
              />
            </Field>

            <Field label={`Text size: ${settings.fontScale}%`}>
              <input
                type="range"
                min={FONT_SCALE_MIN}
                max={FONT_SCALE_MAX}
                step={5}
                value={settings.fontScale}
                onChange={(event) => update({ fontScale: Number(event.target.value) })}
              />
            </Field>

            <div>
              <Button onClick={reset}>Reset to defaults</Button>
            </div>
          </div>
        </Card>

        <BackgroundJobs />
      </div>

      <p className={`muted ${styles.docs}`}>
        Building on InstaReply? The API is documented at <a href="/docs">/docs</a>.
      </p>
    </>
  );
}
