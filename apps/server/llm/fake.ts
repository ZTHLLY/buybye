import { CaseProvider, type ChatResult, type Options } from './provider.ts'

type Outputs = { extract?: unknown; chat?: ChatResult }

export class FakeProvider extends CaseProvider {
  private readonly outputs: Outputs

  constructor(outputs: Outputs = {}, options?: Options) {
    super('fake', options)
    this.outputs = outputs
  }

  protected async doExtract() {
    return structuredClone(this.outputs.extract)
  }

  protected async doChat() {
    return structuredClone(this.outputs.chat ?? { text: '' })
  }
}
