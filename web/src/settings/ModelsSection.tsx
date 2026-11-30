import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'

import { HttpError } from '../api/http'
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
  choicesFailed: boolean
  providers: SignInTarget[] | null
  providersFailed: boolean
}

// useSigningIn answers whether the sign-in dialog stands: the two reads
// happen again when it closes, which is when either list can change.
function useSigningIn({ services }: SettingsSectionProps): boolean {
  return useSyncExternalStore(services.signIn.subscribe, () => services.signIn.get() !== null)
}

// useLists reads the model choices and the providers on mount and again
// each time a sign-in dialog closes. The two reads settle apart, with a
// note of their own: a gateway that cannot list the providers must not hide
// the models (Task 13 fix round 1).
function useLists({ services }: SettingsSectionProps): Lists {
  const signingIn = useSigningIn({ services })
  const [choices, setChoices] = useState<ModelChoice[] | null>(null)
  const [choicesFailed, setChoicesFailed] = useState(false)
  const [providers, setProviders] = useState<SignInTarget[] | null>(null)
  const [providersFailed, setProvidersFailed] = useState(false)
  useEffect(() => {
    if (signingIn) {
      return
    }
    const controller = new AbortController()
    setChoicesFailed(false)
    services.api
      .modelChoices(controller.signal)
      .then(setChoices)
      .catch(() => {
        if (!controller.signal.aborted) {
          setChoicesFailed(true)
        }
      })
    return () => controller.abort()
  }, [services.api, signingIn])
  useEffect(() => {
    if (signingIn) {
      return
    }
    const controller = new AbortController()
    setProvidersFailed(false)
    services.api
      .signInProviders(controller.signal)
      .then(setProviders)
      .catch(() => {
        if (!controller.signal.aborted) {
          setProvidersFailed(true)
        }
      })
    return () => controller.abort()
  }, [services.api, signingIn])
  return { choices, choicesFailed, providers, providersFailed }
}

// switchRefusal is the section's own sentence for a refused switch, with
// the gateway's after it as a detail when it gave one, capitalised: a
// lowercase gateway sentence must never be the whole toast (Ruling R24).
// A detail the gateway left without punctuation gets a period, so the
// toast always closes its sentence.
export const switchRefusal = 'The model could not be switched.'

export function switchError(cause: unknown): string {
  if (!(cause instanceof HttpError) || cause.message === '') {
    return switchRefusal
  }
  const detail = cause.message.charAt(0).toUpperCase() + cause.message.slice(1)
  return `${switchRefusal} ${/[.!?]$/.test(detail) ? detail : `${detail}.`}`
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
  // picked is the choice a switch is in flight for: the select shows it at
  // once, so a slow switch is visible rather than a select that snaps back
  // (Task 13 fix round 1). It clears when the answer lands, which is the
  // model in use again after a refusal.
  const [picked, setPicked] = useState<string | null>(null)
  // The readiness is the model's, as the composer reads it: a model frame
  // moves it, and a bootstrap's own agent_ready does not (Task 13 fix round
  // 1).
  const ready = useStore(services.store, (state) => state.bootstrap?.model.agent_ready ?? false)
  // The groups are keyed by provider id: two providers may share a display
  // name.
  const groups = useMemo(() => {
    const byProvider = new Map<string, { id: string; name: string; models: ModelChoice[] }>()
    for (const choice of choices) {
      const group = byProvider.get(choice.provider) ?? {
        id: choice.provider,
        name: choice.provider_name,
        models: [],
      }
      group.models.push(choice)
      byProvider.set(choice.provider, group)
    }
    return [...byProvider.values()]
  }, [choices])
  const shown = picked ?? current
  const known = choices.some((choice) => choiceKey(choice.provider, choice.id) === shown)
  const pick = (key: string) => {
    const choice = choices.find((entry) => choiceKey(entry.provider, entry.id) === key)
    if (choice === undefined || busy) {
      return
    }
    setBusy(true)
    setPicked(key)
    services.api
      .selectModel(type, choice.provider, choice.id)
      .then((info) => {
        services.store.applyModel(info)
        services.toasts.push('info', `${type === 'main' ? 'Main' : 'Small'} model: ${choice.name}.`)
      })
      .catch((cause: unknown) => services.toasts.push('error', switchError(cause)))
      .finally(() => {
        setPicked(null)
        setBusy(false)
      })
  }
  return (
    <select
      className={styles.select}
      aria-label={label}
      aria-busy={busy ? true : undefined}
      disabled={!ready}
      value={known ? shown : ''}
      onChange={(event) => pick(event.target.value)}
    >
      {known ? null : <option value="">Not set</option>}
      {groups.map((group) => (
        <optgroup key={group.id} label={group.name}>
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
  const { choices, choicesFailed, providers, providersFailed } = useLists(props)
  const model = useStore(services.store, (state) => state.bootstrap?.model ?? null)
  // The readiness is the model's, as ModelSelect reads it: a model frame
  // moves it and the bootstrap's own flag does not (Task 13 fix round 1).
  const ready = model?.agent_ready ?? false
  const main = model === null ? '' : choiceKey(model.provider, model.id)
  const smallKey = model?.small === undefined ? '' : choiceKey(model.small.provider, model.small.id)
  return (
    <>
      <SettingsGroup title="Models">
        {choices === null ? (
          <p className={styles.note}>{choicesFailed ? 'The models could not be read.' : 'Reading the models…'}</p>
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
          <p className={styles.note}>
            {providersFailed ? 'The providers could not be read.' : 'Reading the providers…'}
          </p>
        ) : (
          providers.map((provider) => (
            <SettingRow key={provider.id} title={provider.name} description={provider.configured ? 'Signed in' : 'Not signed in'}>
              <button
                type="button"
                className={styles.button}
                // WCAG 2.5.3: the name contains the visible text.
                aria-label={
                  provider.configured ? `Sign in again to ${provider.name}` : `Sign in to ${provider.name}`
                }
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
