const tape = document.querySelector('.tape')
if (tape && navigator.clipboard) {
  const button = tape.querySelector('button')
  button.hidden = false
  let timer
  button.addEventListener('click', async () => {
    const code = tape.querySelector('code')
    const status = tape.querySelector('[role=status]')
    clearTimeout(timer)
    try {
      await navigator.clipboard.writeText(code.textContent)
      button.textContent = 'Copied'
      status.textContent = 'Install command copied.'
    } catch {
      const range = document.createRange()
      range.selectNodeContents(code)
      const selection = getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      button.textContent = 'Copy manually'
      status.textContent = 'Clipboard unavailable. Copy the selected command.'
    }
    timer = setTimeout(() => { button.textContent = 'Copy'; status.textContent = '' }, 3500)
  })
}

const search = document.querySelector('input[type=search]')
if (search) {
  const nav = search.closest('nav')
  search.parentElement.hidden = false
  search.addEventListener('input', () => {
    const words = search.value.trim().toLowerCase().split(/\s+/)
    let total = 0
    for (const link of nav.querySelectorAll('[data-topics]')) {
      const text = (link.textContent+' '+link.dataset.topics).toLowerCase()
      link.hidden = !words.every(word=>text.includes(word))
      if (!link.hidden) total++
    }
    nav.querySelector('[role=status]').textContent = search.value ? total+(total===1?' matching guide':' matching guides') : ''
  })
}
