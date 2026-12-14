import { test as teardown } from '@playwright/test'
import { removeFixtures } from './fixtures'

teardown('remove order and booking fixtures', async () => {
  await removeFixtures()
})
