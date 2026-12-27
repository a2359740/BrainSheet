import { escapeHtml as esc } from '#app/components/html'
import { ratings } from '#app/core/practice'

// 草稿在本次训练中按题保留。查看解析只记接触时间，自评时再保存文字答案。
export function writtenAnswer(q, reference, record, draft) {
  const editing = !record.rating || draft != null
  const text = editing ? draft?.text ?? '' : record.input
  const drawing = q.type==='作图题'
  return `
    <label for="pb-written">我的答案</label>
    <textarea id="pb-written" maxlength="2000" rows="5" ${editing?'':'readonly'}
      placeholder="${drawing?'可在纸上作图，在这里描述顶点、边或层次关系':'写下答案和推导过程，也可以在纸上作答后直接自评'}">${esc(text)}</textarea>
    ${q.module==='谓词逻辑' && editing ? '<div class="pb-row pb-symbols" aria-label="插入逻辑符号">'+
      [...'∀∃¬∧∨→↔≠'].map(s=>`<button data-pb="symbol" data-id="${s}">${s}</button>`).join('')+'</div>' : ''}
    <div class="pb-row pb-actions">
      <button data-pb="review" ${text.trim()?'':'disabled'}>AI 辅助批改</button>
      <button data-pb="solution" aria-expanded="false" aria-controls="pb-solution">查看解析</button>
      ${editing ? '' : '<button data-pb="redo-written">重新作答</button>'}
    </div>
    <p class="pb-caption">点击批改会将题目、参考解和你的文字答案发送给已配置的模型。AI 反馈仅供参考。</p>
    <p id="pb-feedback" role="status"></p>
    <div id="pb-solution" class="pb-tip" hidden>
      <strong>参考答案</strong><p></p><p></p>
      ${reference.sourceNote ? '<p class="pb-caption">'+esc(reference.sourceNote)+'</p>' : ''}
      ${reference.figure ? '<img alt="'+esc(q.id)+' 参考图" src="'+esc(reference.figure)+'">' : ''}
    </div>
    <div class="pb-row pb-actions pb-self"><strong>自我评价</strong>
      ${ratings.map(label=>`<button data-pb="rate" data-id="${label}" aria-pressed="${!editing && record.rating===label}">${label}</button>`).join('')}
    </div>
    <p class="pb-caption">${editing ? '选择后保存答案和自评。未掌握的题将在 24 小时后提醒复习。' : '已保存 · '+record.rating} 自评不计入客观题得分。</p>`
}

export function bindWritten(panel, reference, drafts, reviewWritten, recordView) {
  const input = panel.querySelector('#pb-written')
  const feedback = panel.querySelector('#pb-feedback')
  const review = panel.querySelector('[data-pb="review"]')
  const solution = panel.querySelector('#pb-solution')
  const toggle = panel.querySelector('[data-pb="solution"]')
  const paragraphs = solution.querySelectorAll('p')
  paragraphs[0].textContent = reference.answer.value
  paragraphs[1].textContent = reference.answer.explanation
  let request
  input.oninput = () => {
    drafts.set(reference.id,{text:input.value})
    request?.abort()
    feedback.textContent = ''
    review.disabled = !input.value.trim()
  }
  toggle.onclick = async () => {
    if (solution.hidden && !await recordView()) return
    solution.hidden = !solution.hidden
    toggle.setAttribute('aria-expanded',String(!solution.hidden))
    toggle.textContent = solution.hidden ? '查看解析' : '收起解析'
  }
  for (const button of panel.querySelectorAll('[data-pb="symbol"]')) button.onclick = () => {
    if (input.value.length >= input.maxLength && input.selectionStart===input.selectionEnd) return
    input.setRangeText(button.dataset.id,input.selectionStart,input.selectionEnd,'end')
    input.focus()
    input.dispatchEvent(new Event('input'))
  }
  review.onclick = async () => {
    const controller = request = new AbortController()
    review.disabled = true
    feedback.textContent = '正在批改…'
    try {
      const result = await reviewWritten({ question:reference, answer:input.value, signal:controller.signal })
      if (controller.signal.aborted) return
      feedback.textContent = !result ? '请先在右上角的模型配置中保存模型，或查看解析后自评。'
        : result.text.trim() || '模型没有返回批改结果，请查看解析后自评。'
    } catch {
      if (!controller.signal.aborted) feedback.textContent = '批改未完成，请检查模型配置和网络。仍可查看解析并自评。'
    } finally {
      if (request === controller) review.disabled = !input.value.trim()
    }
  }
  return () => request?.abort()
}
