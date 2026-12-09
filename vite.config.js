import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    allowedHosts: true // <--- Idagdag ito para payagan ang anumang external host tulad ng ngrok
  }
})