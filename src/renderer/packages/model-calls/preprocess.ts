import type { ModelInterface } from '@shared/models/types'
import { resolveContentImagePart } from '@shared/utils/image-part'
import type { ModelMessage } from 'ai'
import pMap from 'p-map'
import { createModelDependencies } from '@/adapters'
import type { Message } from '../../../shared/types'

export async function imageOCR(ocrModel: ModelInterface, messages: Message[]) {
  const dependencies = await createModelDependencies()

  return await pMap(messages, async (msg) => {
    await pMap(msg.contentParts, async (c) => {
      if (c.type === 'image' && !c.ocrResult) {
        const image = c
        const resolved = await resolveContentImagePart(image, (key) => dependencies.storage.getImage(key))
        if (!resolved.ok) {
          console.warn(`[imageOCR] 跳过无法读取的图片（${image.storageKey || '空 key'}）：${resolved.reason}`)
          return c
        }
        const ocrResult = await doOCR(ocrModel, resolved.image.dataUrl)
        image.ocrResult = ocrResult
        return c
      }
      return c
    })
    return msg
  })
}
async function doOCR(model: ModelInterface, imageData: string) {
  const msg: ModelMessage = {
    role: 'user',
    content: [
      {
        type: 'text',
        text: 'OCR the following image into Markdown. Tables should be formatted as HTML. Do not sorround your output with triple backticks.',
      },
      { type: 'image' as const, image: imageData },
    ],
  }
  const chatResult = await model.chat([msg], {})
  const text = chatResult.contentParts
    .filter((p) => p.type === 'text')
    .map((p) => p.text)
    .join('')

  return text
}
