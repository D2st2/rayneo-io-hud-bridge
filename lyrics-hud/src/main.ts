import { appContext, logger } from 'rapp'
import { GlassesScene } from './GlassesScene'
import { PhoneScene } from './PhoneScene'
import { hudStore } from './store'

export async function main(_argv: string[]) {
  logger.info('[lyrics-hud] starting GlassesScene')
  await appContext.runScene(GlassesScene, { on: 'glasses' })
  logger.info('[lyrics-hud] starting PhoneScene')
  await appContext.runScene(PhoneScene, { on: 'phone' })
  logger.info('[lyrics-hud] scenes started, initializing store')
  void hudStore.init()
}
