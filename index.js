/**
 * UwU Director - SillyTavern Extension
 * Roleplay direction assistant for narrative pacing, length control, and scene guidance
 */

import { getContext } from '../../../st-context.js';
import { extension_settings } from '../../../extensions.js';
import { MacrosParser } from '../../../macros.js';
import { SlashCommandParser } from '../../../slash-commands/SlashCommandParser.js';
import { SlashCommand } from '../../../slash-commands/SlashCommand.js';
import { ARGUMENT_TYPE, SlashCommandNamedArgument } from '../../../slash-commands/SlashCommandArgument.js';

// Constants
const MODULE_NAME = 'uwu-director';

// State
let settings = null;
let lastDirection = ''; // Runtime only - never persisted

// Default settings
const defaultSettings = {
    // Basic
    enabled: true,
    connectionProfile: '',      // Connection Manager profile ID
    maxTokens: 300,             // Max tokens for direction response
    contextWindow: 10,          // Messages to include in {{context}}

    // Context Format
    contextFormat: {
        userLabel: '{{user}}',
        charLabel: '{{char}}',
        separator: ': ',
        messageSeparator: '\n\n',
    },

    // Director Prompt (ChatML support)
    directorPrompt: `<|im_start|>system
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
<|im_end|>`,

    // Injection settings (matching UwU Memory structure)
    injectionVariable: 'direction',
    directionTemplate: '[Director\'s Note: {{content}}]',
};

// ============================================
// Utility Functions
// ============================================

/**
 * Escape HTML special characters
 * @param {string} text - Text to escape
 * @returns {string}
 */
function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// ============================================
// Settings Management
// ============================================

/**
 * Initialize extension settings
 */
function initSettings() {
    if (!extension_settings[MODULE_NAME]) {
        extension_settings[MODULE_NAME] = { ...defaultSettings };
    }

    settings = {
        ...defaultSettings,
        ...extension_settings[MODULE_NAME],
        contextFormat: {
            ...defaultSettings.contextFormat,
            ...(extension_settings[MODULE_NAME].contextFormat || {}),
        },
    };
}

/**
 * Save settings
 */
function saveSettings() {
    extension_settings[MODULE_NAME] = { ...settings };
    const context = getContext();
    context.saveSettingsDebounced();
}

// ============================================
// Connection Profile
// ============================================

/**
 * Get connection profile for direction generation
 * @returns {object|null}
 */
function getConnectionProfile() {
    const context = getContext();

    // Check if ConnectionManagerRequestService is available
    if (!context.ConnectionManagerRequestService) {
        return null;
    }

    // Check if connection manager settings exist
    if (!context.extensionSettings?.connectionManager?.profiles) {
        return null;
    }

    const profiles = context.extensionSettings.connectionManager.profiles;

    // Use specified profile or find default
    if (settings.connectionProfile) {
        const profile = profiles.find(p => p.id === settings.connectionProfile);
        if (profile && profile.api) {
            return profile;
        }
    }

    // Find first valid profile with API
    const validProfile = profiles.find(p => p.api);
    return validProfile || null;
}

/**
 * Populate connection profiles dropdown
 */
function populateConnectionProfiles() {
    const context = getContext();
    const $select = $('#ud-connection-profile');

    // Keep the "Auto" option
    $select.find('option:not(:first)').remove();

    // Check if connection manager is available
    if (!context.extensionSettings?.connectionManager?.profiles) {
        return;
    }

    const profiles = context.extensionSettings.connectionManager.profiles;

    // Add available profiles
    for (const profile of profiles) {
        if (profile.api) {
            const $option = $('<option></option>')
                .val(profile.id)
                .text(profile.name || profile.id);

            if (settings.connectionProfile === profile.id) {
                $option.prop('selected', true);
            }

            $select.append($option);
        }
    }
}

// ============================================
// Context Building
// ============================================

/**
 * Build context from chat messages
 * @param {Array} chat - Chat array
 * @param {number} maxMessages - Max messages to include
 * @returns {string}
 */
function buildContext(chat, maxMessages) {
    if (!chat || chat.length === 0) return '';

    const context = getContext();
    const startIndex = Math.max(0, chat.length - maxMessages);
    const messages = [];

    for (let i = startIndex; i < chat.length; i++) {
        const msg = chat[i];
        if (msg.is_system) continue;

        let label = msg.is_user
            ? settings.contextFormat.userLabel
            : settings.contextFormat.charLabel;
        label = label.replace(/\{\{user\}\}/g, context.name1)
                     .replace(/\{\{char\}\}/g, context.name2);

        messages.push(`${label}${settings.contextFormat.separator}${msg.mes}`);
    }

    return messages.join(settings.contextFormat.messageSeparator);
}

// ============================================
// ChatML Parsing
// ============================================

/**
 * Parse ChatML format tags from prompt
 * @param {string} prompt - Prompt in ChatML format
 * @returns {Array<{role: string, content: string}>}
 */
function parseChatML(prompt) {
    const startPattern = /<\|im_start\|>(\w+)\s*\n/g;
    const starts = [];
    let match;

    while ((match = startPattern.exec(prompt)) !== null) {
        starts.push({
            role: match[1].toLowerCase(),
            index: match.index,
            contentStart: match.index + match[0].length,
        });
    }

    // Fallback: if no ChatML tags found, treat entire prompt as user message
    if (starts.length === 0) {
        return [{ role: 'user', content: prompt.trim() }];
    }

    const messages = [];

    for (let i = 0; i < starts.length; i++) {
        const start = starts[i];
        // Content extends to next <|im_start|> or end of string
        const nextStart = i + 1 < starts.length ? starts[i + 1].index : prompt.length;

        // Extract content
        let content = prompt.substring(start.contentStart, nextStart);

        // Remove <|im_end|> tag if present
        content = content.replace(/<\|im_end\|>\s*$/, '').trim();

        // Only include valid roles with content
        if ((start.role === 'system' || start.role === 'user' || start.role === 'assistant') && content) {
            messages.push({
                role: start.role,
                content: content,
            });
        }
    }

    return messages;
}

// ============================================
// Direction Generation
// ============================================

/**
 * Generate direction using LLM
 * @param {Array} chat - coreChat from interceptor (properly filtered per generation type)
 * @returns {Promise<string>}
 */
async function generateDirection(chat) {
    const context = getContext();

    // Use provided chat (coreChat from interceptor) or fall back to context.chat (for /director test)
    const chatArray = chat || context.chat;

    if (!chatArray || chatArray.length === 0) {
        return '';
    }

    const contextText = buildContext(chatArray, settings.contextWindow);

    // Get character card fields
    const cardFields = context.getCharacterCardFields() || {};

    // Format prompt with variables
    let prompt = settings.directorPrompt;
    prompt = prompt.replace(/\{\{context\}\}/g, contextText);
    prompt = prompt.replace(/\{\{char\}\}/g, context.name2 || '');
    prompt = prompt.replace(/\{\{user\}\}/g, context.name1 || '');
    prompt = prompt.replace(/\{\{char_description\}\}/g, cardFields.description || '');
    prompt = prompt.replace(/\{\{char_personality\}\}/g, cardFields.personality || '');
    prompt = prompt.replace(/\{\{user_persona\}\}/g, cardFields.persona || '');
    prompt = prompt.replace(/\{\{scenario\}\}/g, cardFields.scenario || '');

    try {
        const profile = getConnectionProfile();

        // Use ChatML format with ConnectionManagerRequestService
        if (profile && context.ConnectionManagerRequestService) {
            const messages = parseChatML(prompt);

            const response = await context.ConnectionManagerRequestService.sendRequest(
                profile.id,
                messages,
                settings.maxTokens
            );

            return (response?.content || '').trim();
        } else {
            // Fallback to generateQuietPrompt with plain text (ChatML tags removed)
            const cleanPrompt = prompt
                .replace(/<\|im_start\|>\w+\s*\n/g, '')
                .replace(/<\|im_end\|>/g, '');

            const result = await context.generateQuietPrompt({
                quietPrompt: cleanPrompt,
                quietToLoud: false,
                skipWIAN: true,
                responseLength: settings.maxTokens,
                removeReasoning: true,
            });

            return (result || '').trim();
        }
    } catch (error) {
        console.error(`[${MODULE_NAME}] Direction generation failed:`, error);
        throw error;
    }
}

// ============================================
// Generate Interceptor
// ============================================

/**
 * Generate interceptor - called before each generation.
 *
 * Uses the coreChat passed by SillyTavern (not context.chat) to ensure
 * correct context per generation type:
 * - 'normal': coreChat includes the user's new message
 * - 'regenerate': coreChat has last AI message already removed
 * - 'swipe': coreChat has last AI message already popped
 * - 'continue': coreChat has the AI message being continued
 * - 'impersonate': coreChat is unmodified
 * - 'quiet': skipped (background/extension generation)
 *
 * @param {Array} chat - coreChat array (filtered, type-adjusted by SillyTavern)
 * @param {number} contextSize - Context size
 * @param {Function} abort - Abort function
 * @param {string} type - Generation type
 */
async function uwuDirector_interceptGeneration(chat, contextSize, abort, type) {
    if (!settings?.enabled) return;

    // Skip quiet prompts (background generation like our own)
    if (type === 'quiet') return;

    if (!chat || chat.length === 0) return;

    try {
        // Pass coreChat to ensure correct context per generation type
        const direction = await generateDirection(chat);
        lastDirection = direction;
    } catch (error) {
        console.error(`[${MODULE_NAME}] Interceptor error:`, error);
        // Don't throw - allow generation to continue without direction
    }
}

// Expose to window for SillyTavern to call
window['uwuDirector_interceptGeneration'] = uwuDirector_interceptGeneration;

// ============================================
// Macro Registration
// ============================================

/**
 * Register macros
 */
function registerMacros() {
    const macroName = settings.injectionVariable || 'direction';

    // Register direction macro with configured variable name
    MacrosParser.registerMacro(macroName, () => {
        if (!settings?.enabled || !lastDirection) return '';

        // Apply direction template
        return settings.directionTemplate.replace(/\{\{content\}\}/g, lastDirection);
    }, 'Returns the latest director guidance wrapped in the configured template');
}

// ============================================
// Slash Commands
// ============================================

/**
 * Register slash commands
 */
function registerSlashCommands() {
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'director',
        callback: async (args) => {
            const mode = args.mode || 'toggle';

            switch (mode) {
                case 'on':
                    settings.enabled = true;
                    saveSettings();
                    updateToggleButtonState();
                    updateUIState();
                    toastr.success('Director enabled');
                    return 'Director enabled';

                case 'off':
                    settings.enabled = false;
                    saveSettings();
                    updateToggleButtonState();
                    updateUIState();
                    toastr.info('Director disabled');
                    return 'Director disabled';

                case 'toggle':
                    settings.enabled = !settings.enabled;
                    saveSettings();
                    updateToggleButtonState();
                    updateUIState();
                    toastr.info(`Director ${settings.enabled ? 'enabled' : 'disabled'}`);
                    return `Director ${settings.enabled ? 'enabled' : 'disabled'}`;

                case 'test':
                    if (!settings.enabled) {
                        toastr.warning('Director is disabled');
                        return '';
                    }
                    try {
                        toastr.info('Generating direction...');
                        const direction = await generateDirection();
                        lastDirection = direction;
                        toastr.success(direction || 'No direction generated', 'Director Test', { timeOut: 10000 });
                        return direction;
                    } catch (error) {
                        toastr.error(`Failed: ${error.message}`, 'Director Test');
                        return '';
                    }

                default:
                    return `Unknown mode: ${mode}`;
            }
        },
        namedArgumentList: [
            SlashCommandNamedArgument.fromProps({
                name: 'mode',
                description: 'on, off, toggle, or test',
                typeList: [ARGUMENT_TYPE.STRING],
                defaultValue: 'toggle',
            }),
        ],
        helpString: '<div>Control UwU Director. Modes: on, off, toggle, test</div>',
        returns: 'string',
    }));
}

// ============================================
// Chat Toggle Button
// ============================================

/**
 * Add toggle button to chat input area
 */
function addChatToggleButton() {
    // Remove existing button first
    if ($('#uwu_director_toggle_btn').length) return;

    const buttonHtml = `
        <div id="uwu_director_toggle_btn"
             class="fa-solid fa-clapperboard interactable"
             title="Toggle UwU Director (Click: On/Off)"
             tabindex="0">
        </div>
    `;

    // Insert before mes_impersonate
    const $mesImpersonate = $('#mes_impersonate');
    if ($mesImpersonate.length) {
        $mesImpersonate.before(buttonHtml);
    } else {
        // Fallback: prepend to rightSendForm
        $('#rightSendForm').prepend(buttonHtml);
    }

    // Click event - toggle
    $('#uwu_director_toggle_btn').on('click', function(e) {
        e.preventDefault();
        settings.enabled = !settings.enabled;
        saveSettings();
        updateToggleButtonState();
        updateUIState();
        toastr.info(`Director ${settings.enabled ? 'enabled' : 'disabled'}`);
    });

    // Set initial state
    updateToggleButtonState();
}

/**
 * Update toggle button state
 */
function updateToggleButtonState() {
    const btn = $('#uwu_director_toggle_btn');
    if (!btn.length) return;

    if (settings?.enabled) {
        btn.addClass('ud-active');
        btn.attr('title', 'UwU Director: ON (Click to disable)');
    } else {
        btn.removeClass('ud-active');
        btn.attr('title', 'UwU Director: OFF (Click to enable)');
    }
}

/**
 * Update UI state (sync checkbox with settings)
 */
function updateUIState() {
    $('#ud-enabled').prop('checked', settings?.enabled || false);
}

// ============================================
// Settings UI
// ============================================

/**
 * Create settings HTML
 * @returns {string}
 */
function createSettingsHtml() {
    return `
    <div class="uwu-director-settings">
        <div class="inline-drawer">
            <div class="inline-drawer-toggle inline-drawer-header">
                <b>UwU Director</b>
                <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
            </div>
            <div class="inline-drawer-content">
                <!-- Enable Toggle -->
                <label class="checkbox_label marginTopBot5" for="ud-enabled">
                    <input id="ud-enabled" type="checkbox" ${settings.enabled ? 'checked' : ''}>
                    <span>Enable Director</span>
                </label>

                <hr>
                <h4>Generation Settings</h4>

                <!-- Connection Profile & Max Tokens -->
                <div class="flex-container marginTopBot5">
                    <div class="flex-container flex1 flexFlowColumn">
                        <label for="ud-connection-profile"><small>Connection Profile</small></label>
                        <select id="ud-connection-profile" class="text_pole">
                            <option value="">Auto (First Available)</option>
                        </select>
                    </div>
                    <div class="flex-container flex1 flexFlowColumn">
                        <label for="ud-max-tokens"><small>Max Tokens</small></label>
                        <input type="number" id="ud-max-tokens" class="text_pole" value="${settings.maxTokens}" min="50" max="2000">
                    </div>
                </div>

                <!-- Context Window -->
                <div class="flex-container marginTopBot5">
                    <div class="flex-container flex1 flexFlowColumn">
                        <label for="ud-context-window"><small>Context Window (messages)</small></label>
                        <input type="number" id="ud-context-window" class="text_pole" value="${settings.contextWindow}" min="1" max="50">
                    </div>
                </div>

                <hr>
                <h4>Context Format</h4>

                <!-- User/Char Labels -->
                <div class="flex-container marginTopBot5">
                    <div class="flex-container flex1 flexFlowColumn">
                        <label for="ud-user-label"><small>User Label</small></label>
                        <input type="text" id="ud-user-label" class="text_pole" value="${escapeHtml(settings.contextFormat.userLabel)}">
                    </div>
                    <div class="flex-container flex1 flexFlowColumn">
                        <label for="ud-char-label"><small>Char Label</small></label>
                        <input type="text" id="ud-char-label" class="text_pole" value="${escapeHtml(settings.contextFormat.charLabel)}">
                    </div>
                </div>

                <!-- Separators -->
                <div class="flex-container marginTopBot5">
                    <div class="flex-container flex1 flexFlowColumn">
                        <label for="ud-separator"><small>Separator</small></label>
                        <input type="text" id="ud-separator" class="text_pole" value="${escapeHtml(settings.contextFormat.separator)}" placeholder=": ">
                    </div>
                    <div class="flex-container flex1 flexFlowColumn">
                        <label for="ud-msg-separator"><small>Message Separator</small></label>
                        <input type="text" id="ud-msg-separator" class="text_pole" value="${escapeHtml(settings.contextFormat.messageSeparator.replace(/\n/g, '\\n'))}" placeholder="\\n\\n">
                    </div>
                </div>

                <hr>
                <h4>Director Prompt</h4>

                <div class="flex-container flexFlowColumn marginTopBot5">
                    <textarea id="ud-director-prompt" class="text_pole textarea_compact" rows="8">${escapeHtml(settings.directorPrompt)}</textarea>
                    <small>Variables: {{context}}, {{char}}, {{user}}, {{char_description}}, {{char_personality}}, {{user_persona}}, {{scenario}} | ChatML supported</small>
                </div>

                <hr>
                <h4>Injection</h4>

                <!-- Variable Name -->
                <div class="flex-container flexFlowColumn marginTopBot5">
                    <label for="ud-injection-var"><small>Variable Name (use as {{variableName}})</small></label>
                    <input type="text" id="ud-injection-var" class="text_pole" value="${escapeHtml(settings.injectionVariable)}">
                </div>

                <!-- Direction Template -->
                <div class="flex-container flexFlowColumn marginTopBot5">
                    <label for="ud-direction-template"><small>Direction Template</small></label>
                    <textarea id="ud-direction-template" class="text_pole textarea_compact" rows="2">${escapeHtml(settings.directionTemplate)}</textarea>
                </div>

            </div>
        </div>
    </div>
    `;
}

/**
 * Setup UI event handlers
 */
function setupUIHandlers() {
    // Enable toggle
    $('#ud-enabled').on('change', function() {
        settings.enabled = $(this).is(':checked');
        saveSettings();
        updateToggleButtonState();
    });

    // Connection profile
    $('#ud-connection-profile').on('change', function() {
        settings.connectionProfile = $(this).val();
        saveSettings();
    });

    // Max tokens
    $('#ud-max-tokens').on('input', function() {
        settings.maxTokens = parseInt($(this).val()) || 300;
        saveSettings();
    });

    // Context window
    $('#ud-context-window').on('input', function() {
        settings.contextWindow = parseInt($(this).val()) || 10;
        saveSettings();
    });

    // Context format - User label
    $('#ud-user-label').on('change', function() {
        settings.contextFormat.userLabel = $(this).val() || '{{user}}';
        saveSettings();
    });

    // Context format - Char label
    $('#ud-char-label').on('change', function() {
        settings.contextFormat.charLabel = $(this).val() || '{{char}}';
        saveSettings();
    });

    // Context format - Separator
    $('#ud-separator').on('change', function() {
        settings.contextFormat.separator = $(this).val();
        saveSettings();
    });

    // Context format - Message separator
    $('#ud-msg-separator').on('change', function() {
        // Convert escaped newlines back to actual newlines
        settings.contextFormat.messageSeparator = $(this).val().replace(/\\n/g, '\n');
        saveSettings();
    });

    // Director prompt
    $('#ud-director-prompt').on('change', function() {
        settings.directorPrompt = $(this).val();
        saveSettings();
    });

    // Injection variable name
    $('#ud-injection-var').on('change', function() {
        settings.injectionVariable = $(this).val() || 'direction';
        saveSettings();
        // Re-register macro with new name
        registerMacros();
    });

    // Direction template
    $('#ud-direction-template').on('change', function() {
        settings.directionTemplate = $(this).val() || '[Director\'s Note: {{content}}]';
        saveSettings();
    });
}

// ============================================
// Main Initialization
// ============================================

jQuery(async () => {
    console.log(`[${MODULE_NAME}] Initializing...`);

    // Initialize settings
    initSettings();

    // Create and append settings UI
    const settingsHtml = createSettingsHtml();
    $('#extensions_settings2').append(settingsHtml);

    // Setup UI handlers
    setupUIHandlers();

    // Populate connection profiles dropdown
    populateConnectionProfiles();

    // Add chat toggle button
    addChatToggleButton();

    // Register macros
    registerMacros();

    // Register slash commands
    registerSlashCommands();

    // Event handlers
    const context = getContext();
    const eventSource = context.eventSource;
    const eventTypes = context.eventTypes;

    // CHAT_CHANGED: Update button state
    if (eventTypes.CHAT_CHANGED) {
        eventSource.on(eventTypes.CHAT_CHANGED, () => {
            updateToggleButtonState();
        });
    }

    console.log(`[${MODULE_NAME}] Initialized`);
});
