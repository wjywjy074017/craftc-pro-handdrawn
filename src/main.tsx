import React from 'react'
import ReactDOM from 'react-dom/client'
import '@xterm/xterm/css/xterm.css'
import App from './App'
import updateConfig from '../update-config.json'
import './styles.css'

// 首帧标题：在 React 挂载前就写入产品名，避免窗口标题闪现原版名称。
document.title = updateConfig.productName

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
