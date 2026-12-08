import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      // AsyncStorage 依赖 react-native NativeModules，node 环境跑不了；
      // 测试统一走内存实现（tests/mocks/async-storage.ts）
      '@react-native-async-storage/async-storage': resolve(
        __dirname,
        'tests/mocks/async-storage.ts'
      ),
      // expo-file-system 依赖原生模块：测试用内存文件系统（tests/mocks/file-system.ts）
      'expo-file-system/legacy': resolve(__dirname, 'tests/mocks/file-system.ts')
    }
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts']
  }
})
