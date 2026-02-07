# 🎬 UwU Director

A roleplay direction assistant for SillyTavern that provides narrative pacing, length control, and scene guidance before each generation.

## ✨ Features

- **Automatic Direction**: Generates fresh direction before every AI response
- **Custom Prompts**: Write your own director prompt with ChatML support
- **Character-Aware**: Uses character card, personality, scenario, and user persona for context-aware direction
- **Edge Case Handling**: Correctly handles regenerate, swipe, continue, and impersonate generation types
- **Macro Injection**: Makes direction available via configurable macro (e.g., `{{direction}}`)
- **Quick Toggle**: Click the clapperboard icon next to the input field to enable/disable

## 📋 Requirements

- SillyTavern (latest version)
- Connection Manager with at least one configured profile

## 📦 Installation

### Via SillyTavern (Recommended)

1. Open SillyTavern and go to **Extensions** tab
2. Click **Install extension**
3. Paste the repository URL: `https://github.com/ICSLI/SillyTavern-UwU-Director`
4. Click **Save**

### Manual Installation

1. Clone or download this repository
2. Copy the folder to `SillyTavern/public/scripts/extensions/third-party/SillyTavern-UwU-Director/`
3. Restart SillyTavern

## ⚙️ Settings

### Generation Settings

| Setting | Description |
|---------|-------------|
| **Connection Profile** | Select the LLM profile to use for direction generation |
| **Max Tokens** | Maximum tokens for the direction response (default: 300) |
| **Context Window** | Number of recent messages to include in `{{context}}` (default: 10) |

### Context Format

| Setting | Description |
|---------|-------------|
| **User Label** | Label for user messages (e.g., `{{user}}`) |
| **Char Label** | Label for character messages (e.g., `{{char}}`) |
| **Separator** | Separator between label and message (e.g., `: `) |
| **Message Separator** | Separator between messages (e.g., `\n\n` for double line break) |

### Injection

| Setting | Description |
|---------|-------------|
| **Variable Name** | Macro name to use in prompts (default: `direction`) |
| **Direction Template** | Template wrapping the direction output (default: `[Director's Note: {{content}}]`) |

## 📖 Usage

### How It Works

1. Before each generation, the Director sends your prompt to the configured LLM
2. The LLM returns a direction (narrative guidance)
3. The direction is made available as a macro (e.g., `{{direction}}`)
4. Place the macro in your System Prompt, Author's Note, or other prompt fields

### Quick Toggle

Click the **clapperboard icon** next to the chat input field to toggle the Director on/off.

### Slash Command

```
/director mode=on|off|toggle|test
```

| Mode | Behavior |
|------|----------|
| `toggle` | Toggle on/off (default) |
| `on` | Enable Director |
| `off` | Disable Director |
| `test` | Generate direction and display result |

## 📝 Prompt Variables

| Variable | Description |
|----------|-------------|
| `{{context}}` | Recent conversation messages (formatted with labels) |
| `{{char}}` | Character's name |
| `{{user}}` | User's name |
| `{{char_description}}` | Character description from the card |
| `{{char_personality}}` | Character personality from the card |
| `{{user_persona}}` | User's persona description |
| `{{scenario}}` | Current scenario |

### Default Prompt

```
<|im_start|>system
You are a story director assistant for roleplay. Analyze the conversation and provide brief direction for the next response.
<|im_end|>
<|im_start|>user
<conversation>
{{context}}
</conversation>

Provide direction for {{char}}'s next response, focusing on:
- Narrative pacing and flow
- Emotional tone and atmosphere
- Suggested actions or plot elements
- Response length guidance

Keep your direction concise (2-3 sentences).
<|im_end|>
```

## 💉 Injection

The `{{direction}}` macro (or your custom variable name) outputs the generated direction wrapped in the configured template.

### Example

With default settings, if the Director generates:

> Focus on building tension through short, clipped dialogue. The character should notice something unsettling in the environment.

The `{{direction}}` macro will output:

```
[Director's Note: Focus on building tension through short, clipped dialogue. The character should notice something unsettling in the environment.]
```

Place `{{direction}}` in your Author's Note or System Prompt to inject this into the generation context.

### Template Variable

| Variable | Description |
|----------|-------------|
| `{{content}}` | The raw direction output from the LLM |

## 📄 License

[MIT](LICENSE)
