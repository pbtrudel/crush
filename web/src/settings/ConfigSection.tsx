import { useEffect, useMemo, useRef, useState } from 'react'

import type { SkillInfo } from '../composer/api'
import { useTwoPress, type TwoPressState } from '../panel/twoPress'
import { useStore } from '../store/store'
import type { ConfigInfo } from './api'
import {
  refusalText,
  SettingRow,
  SettingsButton,
  SettingsGroup,
  useRowDescription,
} from './Section'
import type { SettingsSectionDef, SettingsSectionProps } from './sections'
import styles from './Settings.module.css'

// The section's own sentences for a refused action, with the gateway's
// after them (Ruling R24).
export const reloadRefusal = 'The configuration could not be reloaded.'
export const teamsRefusal = 'Agent Teams could not be changed.'
export const initRefusal = 'The project could not be initialized.'
export const skillRefusal = 'The skill could not be changed.'
export const skillsRefusal = 'The skills could not be reloaded.'
export const detachRefusal = 'Web mode could not be stopped.'

// detachDone is what a Stop web mode press says once the gateway took it: the
// tab disconnects, so the person needs to know the terminal still runs and how
// to get back (Ruling R3).
export const detachDone = 'Web mode is stopping. Run /web in the terminal to start it again.'

// stopKey names the section's one two-press arm (Rulings R3, R22).
const stopKey = 'web-mode'

interface Lists {
  config: ConfigInfo | null
  configFailed: boolean
  skills: SkillInfo[] | null
  skillsFailed: boolean
}

// useLists reads the config and the skills on mount, after each change made
// here, and whenever a config_changed frame moves the store's configRevision.
// The two reads settle apart, with a note of their own.
function useLists({ services }: SettingsSectionProps, refresh: number): Lists {
  const revision = useStore(services.store, (state) => state.configRevision)
  const [config, setConfig] = useState<ConfigInfo | null>(null)
  const [configFailed, setConfigFailed] = useState(false)
  const [skills, setSkills] = useState<SkillInfo[] | null>(null)
  const [skillsFailed, setSkillsFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    setConfigFailed(false)
    services.api
      .config(controller.signal)
      .then(setConfig)
      .catch(() => {
        if (!controller.signal.aborted) {
          setConfigFailed(true)
        }
      })
    return () => controller.abort()
  }, [refresh, revision, services.api])
  useEffect(() => {
    const controller = new AbortController()
    setSkillsFailed(false)
    services.api
      .skills(controller.signal)
      .then(setSkills)
      .catch(() => {
        if (!controller.signal.aborted) {
          setSkillsFailed(true)
        }
      })
    return () => controller.abort()
  }, [refresh, revision, services.api])
  return { config, configFailed, skills, skillsFailed }
}

// projectText is the project row's description. The gateway leaves
// project_needs_init out when its read could not answer, and an absent key
// claims nothing (Ruling R14).
function projectText(needsInit: boolean | undefined): string {
  if (needsInit === undefined) {
    return 'Crush could not tell whether this project is initialized.'
  }
  return needsInit
    ? 'This project has not been initialized yet.'
    : 'This project is initialized. Running it again writes the project notes anew.'
}

// TeamsToggle is the Agent Teams switch. The visible label is the control's
// name, and the row's description is its description: a name that shared the
// visible text with nothing (an On/Off state, say) would fail WCAG 2.5.3.
function TeamsToggle({ checked, onChange }: { checked: boolean; onChange(): void }) {
  const descriptionId = useRowDescription()
  return (
    <label>
      <input
        type="checkbox"
        checked={checked}
        aria-describedby={descriptionId}
        onChange={onChange}
      />{' '}
      Agent Teams
    </label>
  )
}

function stopText(state: TwoPressState): string {
  if (state === 'armed') {
    return 'Stop now'
  }
  return state === 'failed' ? 'Failed' : 'Stop web mode'
}

function stopName(state: TwoPressState): string {
  switch (state) {
    case 'armed':
      return 'Confirm stopping web mode'
    case 'pending':
      return 'Stopping web mode'
    case 'failed':
      return 'Stop web mode failed'
    default:
      return 'Stop web mode'
  }
}

function ConfigBody(props: SettingsSectionProps) {
  const { services } = props
  const [refresh, setRefresh] = useState(0)
  const { config, configFailed, skills, skillsFailed } = useLists(props, refresh)
  const stale = useStore(services.store, (state) => state.configStale)
  const stop = useTwoPress(useMemo(() => new Set([stopKey]), []))
  const stopState = stop.stateOf(stopKey)
  const stopButton = useRef<HTMLButtonElement>(null)
  // The armed button changes its name: the focus stays on it.
  useEffect(() => {
    if (stopState === 'armed') {
      stopButton.current?.focus()
    }
  }, [stopState])
  // perform runs one action, says it is done when it is, words a refusal
  // its own way, and reads the lists again either way.
  const perform = (refusal: string, run: () => Promise<unknown>, done?: string) => {
    run()
      .then(() => {
        if (done !== undefined) {
          services.toasts.push('info', done)
        }
      })
      .catch((cause: unknown) => services.toasts.push('error', refusalText(refusal, cause)))
      .finally(() => setRefresh((count) => count + 1))
  }
  // initialize opens the session the project notes are written in, which is
  // where the person wants to be next. One press starts one run: the button
  // is aria-disabled and ignores the presses that land while it is out.
  const [initializing, setInitializing] = useState(false)
  const initialize = () => {
    if (initializing) {
      return
    }
    setInitializing(true)
    services.api
      .initProject()
      .then((sessionId) => {
        services.store.selectSession(sessionId)
        services.toasts.push('info', 'Initializing the project in a new session.')
        services.launcher.close()
      })
      .catch((cause: unknown) => services.toasts.push('error', refusalText(initRefusal, cause)))
      .finally(() => setInitializing(false))
  }
  return (
    <>
      <SettingsGroup title="Crush">
        {config === null ? (
          <p className={styles.note}>
            {configFailed ? 'The configuration could not be read.' : 'Reading the configuration…'}
          </p>
        ) : (
          <>
            {configFailed ? <p className={styles.note}>The configuration could not be refreshed.</p> : null}
            <SettingRow
              title="Configuration"
              description={
                stale
                  ? 'A config file changed on disk. Reload to apply it.'
                  : "Read the config files again and apply them, as the terminal's Reload Configuration does."
              }
            >
              <SettingsButton
                label="Reload configuration"
                onClick={() =>
                  perform(
                    reloadRefusal,
                    async () => {
                      await services.api.reloadConfig()
                      // The post answered 204: the files the notice named were
                      // read and applied, so the tab drops the notice itself
                      // rather than wait for a config_changed frame the
                      // connection can drop.
                      services.store.set({ configStale: false })
                    },
                    'Configuration reloaded.',
                  )
                }
              >
                Reload
              </SettingsButton>
            </SettingRow>
            <SettingRow
              title="Agent Teams"
              description="Let the agent lead a team of teammates. Saved in the global config."
            >
              <TeamsToggle
                checked={config.agent_teams}
                onChange={() =>
                  perform(
                    teamsRefusal,
                    () => services.api.setAgentTeams(!config.agent_teams),
                    config.agent_teams ? 'Agent Teams off.' : 'Agent Teams on.',
                  )
                }
              />
              <span aria-hidden="true">{config.agent_teams ? 'On' : 'Off'}</span>
            </SettingRow>
            <SettingRow title="Project" description={projectText(config.project_needs_init)}>
              <button
                type="button"
                className={styles.button}
                aria-disabled={initializing ? true : undefined}
                onClick={initialize}
              >
                Initialize project
              </button>
            </SettingRow>
          </>
        )}
      </SettingsGroup>
      <SettingsGroup title="Skills">
        {skills === null ? (
          <p className={styles.note}>
            {skillsFailed ? 'The skills could not be read.' : 'Reading the skills…'}
          </p>
        ) : (
          <>
            {skillsFailed ? <p className={styles.note}>The skills could not be refreshed.</p> : null}
            {skills.length === 0 ? <p className={styles.note}>No skills were found.</p> : null}
            {skills.map((skill) => (
              <SettingRow
                key={skill.name}
                title={skill.name}
                description={[
                  skill.description,
                  skill.disabled ? 'Disabled for this repository' : 'Enabled',
                ]
                  .filter((part) => part !== '')
                  .join(' · ')}
              >
                <SettingsButton
                  label={`${skill.disabled ? 'Enable' : 'Disable'} ${skill.name}`}
                  onClick={() =>
                    perform(skillRefusal, () => services.api.setSkillDisabled(skill.name, !skill.disabled))
                  }
                >
                  {skill.disabled ? 'Enable' : 'Disable'}
                </SettingsButton>
              </SettingRow>
            ))}
            <SettingRow title="All skills" description="Look for new and changed skills on disk.">
              <SettingsButton
                label="Reload skills"
                onClick={() => perform(skillsRefusal, () => services.api.reloadSkills(), 'Skills reloaded.')}
              >
                Reload
              </SettingsButton>
            </SettingRow>
          </>
        )}
      </SettingsGroup>
      <SettingsGroup title="Web mode">
        <SettingRow
          title="Stop web mode"
          description={
            'Disconnects every tab of this Crush. The terminal and the session keep running; /web starts it again.'
          }
        >
          <button
            ref={stopButton}
            type="button"
            className={styles.button}
            aria-label={stopName(stopState)}
            aria-disabled={stopState === 'pending' ? true : undefined}
            onClick={() =>
              stop.press(stopKey, async () => {
                try {
                  await services.api.detach()
                } catch (cause) {
                  services.toasts.push('error', refusalText(detachRefusal, cause))
                  return false
                }
                services.toasts.push('info', detachDone)
                // The dialog has nothing left to show once the gateway stops
                // (Ruling R27): closing it hands the keyboard back through
                // land(), and the shell's stopped line carries on.
                services.launcher.close()
                return true
              })
            }
          >
            {stopText(stopState)}
          </button>
        </SettingRow>
      </SettingsGroup>
    </>
  )
}

export const configSection: SettingsSectionDef = { id: 'config', label: 'Config', Body: ConfigBody }
