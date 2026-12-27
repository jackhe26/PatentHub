/** 设置弹窗：API Key / API 地址 / 模型 / 服务端能力开关 / 用户元信息（latest_reminder）*/
import type { Settings } from '../types'

interface SettingsModalProps {
  settings: Settings
  onChange: (patch: Partial<Settings>) => void
  onClose: () => void
  t: (key: string) => string
}

export default function SettingsModal({ settings, onChange, onClose, t }: SettingsModalProps) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(event) => event.stopPropagation()}>
        <div className="modal-header">
          <h3>{t('settings')}</h3>
          <button type="button" className="icon-button" onClick={onClose}>
            ×
          </button>
        </div>

        <div className="modal-body">
          <label className="field">
            <span>{t('apiKey')}</span>
            <input
              type="password"
              value={settings.apiKey}
              placeholder={t('apiKeyPlaceholder')}
              autoComplete="off"
              onChange={(event) => onChange({ apiKey: event.target.value })}
            />
          </label>

          <label className="field">
            <span>{t('apiOrigin')}</span>
            <input
              type="text"
              value={settings.apiOrigin}
              placeholder="https://api.deepseek.com"
              onChange={(event) => onChange({ apiOrigin: event.target.value })}
            />
            <small>{t('apiOriginHint')}</small>
          </label>

          <label className="field">
            <span>{t('model')}</span>
            <input type="text" value={settings.model} onChange={(event) => onChange({ model: event.target.value })} />
          </label>

          <label className="field">
            <span>{t('docParseMode')}</span>
            <select
              value={settings.docParseMode}
              onChange={(event) => onChange({ docParseMode: event.target.value as Settings['docParseMode'] })}
            >
              <option value="layout">{t('docParseLayout')}</option>
              <option value="text">{t('docParseText')}</option>
            </select>
          </label>

          <label className="field">
            <span>{t('ttsVoice')}</span>
            <select
              value={settings.ttsVoice}
              onChange={(event) => onChange({ ttsVoice: event.target.value as Settings['ttsVoice'] })}
            >
              <option value="stella">{t('ttsVoiceStella')}</option>
              <option value="tide">{t('ttsVoiceTide')}</option>
            </select>
            <small>{t('ttsVoiceHint')}</small>
          </label>

          <div className="field-row">
            <label className="check">
              <input
                type="checkbox"
                checked={settings.thinking}
                onChange={(event) => onChange({ thinking: event.target.checked })}
              />
              {t('thinking')}
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={settings.webSearch}
                onChange={(event) => onChange({ webSearch: event.target.checked })}
              />
              {t('webSearch')}
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={settings.readUrl}
                onChange={(event) => onChange({ readUrl: event.target.checked })}
              />
              {t('readUrl')}
            </label>
          </div>

          <div className="field-row">
            <label className="check">
              <input
                type="checkbox"
                checked={settings.safetyCheck}
                onChange={(event) => onChange({ safetyCheck: event.target.checked })}
              />
              {t('safetyCheck')}
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={settings.autoTitle}
                onChange={(event) => onChange({ autoTitle: event.target.checked })}
              />
              {t('autoTitle')}
            </label>
          </div>

          <label className="check">
            <input
              type="checkbox"
              checked={settings.sendReminder}
              onChange={(event) => onChange({ sendReminder: event.target.checked })}
            />
            {t('sendReminder')}
          </label>

          <div className="field-row">
            <label className="field grow">
              <span>{t('location')}</span>
              <input
                type="text"
                value={settings.location}
                placeholder={t('locationPlaceholder')}
                onChange={(event) => onChange({ location: event.target.value })}
              />
            </label>
            <label className="field">
              <span>{t('platformLabel')}</span>
              <select
                value={settings.platformLabel}
                onChange={(event) => onChange({ platformLabel: event.target.value as Settings['platformLabel'] })}
              >
                <option value="Web">Web</option>
                <option value="App">App</option>
              </select>
            </label>
            <label className="field">
              <span>{t('language')}</span>
              <select
                value={settings.language}
                onChange={(event) => onChange({ language: event.target.value as Settings['language'] })}
              >
                <option value="zh-Hans">中文</option>
                <option value="en">English</option>
              </select>
            </label>
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn primary" onClick={onClose}>
            {t('close')}
          </button>
        </div>
      </div>
    </div>
  )
}
