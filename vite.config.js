export default {
  base: './',
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/luxon/')) return 'dates'
          if (id.includes('/node_modules/zod/')) return 'validation'
        },
      },
    },
  },
}
