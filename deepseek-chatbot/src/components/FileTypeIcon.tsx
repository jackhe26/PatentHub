/**
 * 文件类型图标（复用 PatentHub 主项目 `src/renderer/components/FileIcon.tsx` 的扩展名→icons8 图标映射）
 * 图标来源：`src/renderer/static/icons/icons8-*-48.png`（已复制到本模块 `src/assets/icons/`，保持模块独立打包）
 */
import mdIcon from '../assets/icons/icons8-markdown-48.png'
import htmlIcon from '../assets/icons/icons8-html-48.png'
import docxIcon from '../assets/icons/icons8-word-file-48.png'
import pdfIcon from '../assets/icons/icons8-pdf-48.png'
import xlsxIcon from '../assets/icons/icons8-xls-48.png'
import pptIcon from '../assets/icons/icons8-ppt-48.png'
import csvIcon from '../assets/icons/icons8-csv-48.png'
import tsIcon from '../assets/icons/icons8-typescript-48.png'
import jsIcon from '../assets/icons/icons8-javascript-48.png'
import jsonIcon from '../assets/icons/icons8-json-48.png'
import cssIcon from '../assets/icons/icons8-css-48.png'
import pythonIcon from '../assets/icons/icons8-python-48.png'
import javaIcon from '../assets/icons/icons8-java-48.png'
import cIcon from '../assets/icons/icons8-c-48.png'
import cppIcon from '../assets/icons/icons8-cpp-48.png'
import phpIcon from '../assets/icons/icons8-php-48.png'
import goIcon from '../assets/icons/icons8-golang-48.png'
import swiftIcon from '../assets/icons/icons8-swift-48.png'
import rubyIcon from '../assets/icons/icons8-ruby-48.png'
import cSharpIcon from '../assets/icons/icons8-c-sharp-48.png'
import rustIcon from '../assets/icons/icons8-rust-48.png'
import shellIcon from '../assets/icons/icons8-shell-48.png'
import xmlIcon from '../assets/icons/icons8-xml-48.png'
// WPS Office 图标
import wpsIcon from '../assets/icons/icons8-wps-writer-48.png'
import etIcon from '../assets/icons/icons8-wps-spreadsheets-48.png'
import dpsIcon from '../assets/icons/icons8-wps-presentation-48.png'
import { IconDocument } from './icons'

const EXT_ICON_MAP: Record<string, string> = {
  md: mdIcon,
  htm: htmlIcon,
  htmx: htmlIcon,
  html: htmlIcon,
  doc: docxIcon,
  docx: docxIcon,
  pdf: pdfIcon,
  xls: xlsxIcon,
  xlsx: xlsxIcon,
  ppt: pptIcon,
  pptx: pptIcon,
  csv: csvIcon,
  // WPS Office 私有格式
  wps: wpsIcon,
  et: etIcon,
  dps: dpsIcon,

  ts: tsIcon,
  tsx: tsIcon,
  js: jsIcon,
  jsx: jsIcon,
  mjs: jsIcon,
  json: jsonIcon,
  css: cssIcon,
  sass: cssIcon,
  less: cssIcon,
  scss: cssIcon,
  styl: cssIcon,
  stylus: cssIcon,
  py: pythonIcon,
  java: javaIcon,
  c: cIcon,
  h: cIcon,
  cpp: cppIcon,
  cxx: cppIcon,
  cc: cppIcon,
  hh: cppIcon,
  hpp: cppIcon,
  hxx: cppIcon,
  php: phpIcon,
  go: goIcon,
  swift: swiftIcon,
  rb: rubyIcon,
  cs: cSharpIcon,
  rs: rustIcon,
  sh: shellIcon,
  cmd: shellIcon,
  bat: shellIcon,
  ps1: shellIcon,
  bash: shellIcon,
  xml: xmlIcon,
}

export function fileTypeIconSrc(filename: string): string | undefined {
  const ext = filename.split('.').pop()?.toLowerCase() || ''
  return EXT_ICON_MAP[ext]
}

export default function FileTypeIcon({
  filename,
  size = 18,
  className = '',
}: {
  filename: string
  size?: number
  className?: string
}) {
  const src = fileTypeIconSrc(filename)
  if (src) {
    return (
      <img
        className={`file-type-icon ${className}`.trim()}
        src={src}
        width={size}
        height={size}
        alt=""
        aria-hidden="true"
      />
    )
  }
  return <IconDocument size={size} className={`file-type-icon-fallback ${className}`.trim()} />
}
