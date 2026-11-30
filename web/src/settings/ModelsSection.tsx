import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'

import { errorText } from '../app/toasts'
import type { ModelChoice } from '../composer/api'
import type { SignInTarget } from '../interactions/api'
import { useStore } from '../store/store'
import { SettingRow, SettingsGroup } from './Section'
import type { SettingsSectionDef, SettingsSectionProps } from './sections'
import styles from './Settings.module.css'

// choiceKey names one model in a select: a provider id and a model id can
// each hold any character but NUL.
export function choiceKey(provider: string, id: string): string {
  return `${provider}\u0000${id}`
}

interface Lists {
  choices: ModelChoice[] | null
  providers: SignInTarget[] | null
  failed: boolean
}

// useLists reads the model choices and the providers on mount and again
// each time a sign-in dialog closes, which is when either can change.
function useLists({ services }: SettingsSectionProps): Lists {
  const signingIn = useSyncExternalStore(services.signIn.subscribe, () => services.signIn.get() !== null)
  const [lists, setLists] = useState<Lists>({ choices: null, providers: null, failed: false })
  useEffect(() => {
    if (signingIn) {
      return
    }
    const controller = new AbortController()
    Promise.all([services.api.modelChoices(controller.signal), services.api.signInProviders(controller.signal)])
      .then(([choices, providers]) => setLists({ choices, providers, failed: false }))
      .catch(() => {
        if (!controller.signal.aborted) {
          setLists((current) => ({ ...current, failed: true }))
        }
      })
    return () => controller.abort()
  }, [services.api, signingIn])
  return lists
}

function ModelSelect({
  label,
  type,
  current,
  choices,
  services,
}: {
  label: string
  type: 'main' | 'small'
  current: string
  choices: ModelChoice[]
  services: SettingsSectionProps['services']
}) {
  const [busy, setBusy] = useState(false)
  const ready = useStore(services.store, (state) => state.bootstrap?.agent_ready ?? false)
  const groups = useMemo(() => {
    const byProvider = new Map<string, { name: string; models: ModelChoice[] }>()
    for (const choice of choices) {
      const group = byProvider.get(choice.provider) ?? { name: choice.provider_name, models: [] }
      group.models.push(choice)
      byProvider.set(choice.provider, group)
    }
    return [...byProvider.values()]
  }, [choices])
  const known = choices.some((choice) => choiceKey(choice.provider, choice.id) === current)
  const pick = (key: string) => {
    const choice = choices.find((entry) => choiceKey(entry.provider, entry.id) === key)
    if (choice === undefined || busy) {
      return
    }
    setBusy(true)
    services.api
      .selectModel(type, choice.provider, choice.id)
      .then((info) => {
        services.store.applyModel(info)
        services.toasts.push('info', `${type === 'main' ? 'Main' : 'Small'} model: ${choice.name}.`)
      })
      .catch((cause: unknown) => services.toasts.push('error', errorText(cause)))
      .finally(() => setBusy(false))
  }
  return (
    <select
      className={styles.select}
      aria-label={label}
      aria-busy={busy}
      disabled={!ready}
      value={known ? current : ''}
      onChange={(event) => pick(event.target.value)}
    >
      {known ? null : <option value="">Not set</option>}
      {groups.map((group) => (
        <optgroup key={group.name} label={group.name}>
          {group.models.map((choice) => (
            <option key={choiceKey(choice.provider, choice.id)} value={choiceKey(choice.provider, choice.id)}>
              {choice.name}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  )
}

function ModelsBody(props: SettingsSectionProps) {
  const { services } = props
  const { choices, providers, failed } = useLists(props)
  const model = useStore(services.store, (state) => state.bootstrap?.model ?? null)
  const ready = useStore(services.store, (state) => state.bootstrap?.agent_ready ?? false)
  const main = model === null ? '' : choiceKey(model.provider, model.id)
  const smallKey = model?.small === undefined ? '' : choiceKey(model.small.provider, model.small.id)
  return (
    <>
      <SettingsGroup title="Models">
        {choices === null ? (
          <p className={styles.note}>{failed ? 'The models could not be read.' : 'Reading the models…'}</p>
        ) : (
          <>
            <SettingRow
              title="Main model"
              description={ready ? "The model every session's turns run on." : 'Finish setting up Crush in the terminal, then choose a model.'}
            >
              <ModelSelect label="Main model" type="main" current={main} choices={choices} services={services} />
            </SettingRow>
            <SettingRow title="Small model" description="The model Crush uses for titles and summaries.">
              <ModelSelect label="Small model" type="small" current={smallKey} choices={choices} services={services} />
            </SettingRow>
          </>
        )}
      </SettingsGroup>
      <SettingsGroup title="Providers">
        {providers === null ? (
          <p className={styles.note}>{failed ? 'The providers could not be read.' : 'Reading the providers…'}</p>
        ) : (
          providers.map((provider) => (
            <SettingRow key={provider.id} title={provider.name} description={provider.configured ? 'Signed in' : 'Not signed in'}>
              <button
                type="button"
                className={styles.button}
                aria-label={`Sign in to ${provider.name}`}
                onClick={() => services.signIn.open(provider.id)}
              >
                {provider.configured ? 'Sign in again' : 'Sign in'}
              </button>
            </SettingRow>
          ))
        )}
      </SettingsGroup>
    </>
  )
}

export const modelsSection: SettingsSectionDef = { id: 'models', label: 'Models and providers', Body: ModelsBody }
