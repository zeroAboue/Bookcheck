# AI Coding Agent Instructions for Spec Checker

## Project Overview
This is a Node.js web application that uses AI to analyze specification documents (PDF/Excel) for errors and extract structured information. The system processes technical specs, identifies inconsistencies, and presents findings in a three-panel interface.

## Architecture
- **Backend**: Express.js server with single `/analyze` endpoint that calls DeepSeek API
- **Frontend**: Vanilla JS with PDF.js for document preview and XLSX.js for Excel parsing
- **Data Flow**: File upload → Text extraction → AI analysis → Structured JSON response → Table/error display

## Key Components
- `server.js`: Handles file uploads, text extraction, AI API calls with detailed Chinese prompts
- `app.js`: Manages PDF/Excel preview, navigation, and result rendering
- `index.html`: Three-panel layout (upload/preview | extracted info | errors)

## Critical Workflows

### Setup & Development
```bash
# Configure API key in .env
DEEPSEEK_API_KEY=sk-xxxxxxxxxxxxx

# Start server
npm start  # or npm run dev for auto-reload

# Access at http://localhost:3000
```

### File Processing
- Supports PDF (via PDF.js) and Excel (via XLSX.js)
- Extracts text content for AI analysis
- Validates file types on upload

### AI Analysis
- Uses DeepSeek API with temperature 0.1 for consistent extraction
- Detailed prompt extracts 9 specific categories: productInfo, structuralDimensions, materials, physicalProperties, electricalProperties, printingInfo, versionHistory, approvalInfo, specifications
- Detects only 100% certain errors: spelling, logic, calculation, data inconsistency, severe format issues
- Returns strict JSON format with `extractedInfo` and `errors` arrays

## Project-Specific Patterns

### AI Prompt Structure
- Always use Chinese prompts for spec document analysis
- Extract dimensions with "图片: X / 文字: Y" format when values differ between visuals and text
- For cable products, prioritize cross-section diagram dimensions
- Structure materials as hierarchical arrays for multi-layer products
- Use nested objects/arrays for complex electrical parameters

### Error Handling
- API key validation on server startup with test request
- 403 errors trigger detailed setup instructions in console
- JSON parsing with regex fallback for malformed AI responses
- File type validation with user-friendly error messages

### Frontend Rendering
- Table-based display for extracted info (property-value pairs)
- Color-coded errors: red for critical, yellow for format issues
- PDF canvas rendering with zoom/page navigation controls
- Drag-and-drop file upload with visual feedback

### Code Organization
- Single-file components (server.js, app.js) for simplicity
- Environment-based configuration (.env for API keys)
- Static file serving for frontend assets
- CORS enabled for local development

## Integration Points
- **DeepSeek API**: Primary AI service for document analysis
- **PDF.js**: Client-side PDF rendering and text extraction
- **XLSX.js**: Excel file parsing and text extraction
- **Express File Upload**: Server-side multipart handling

## Development Conventions
- Use `console.log` extensively for debugging API responses and extracted data
- Validate API key on startup with immediate feedback
- Handle both object and array formats for electrical properties
- Display empty states gracefully when no data/errors found

## Common Pitfalls
- API key configuration is critical - server won't function without valid DEEPSEEK_API_KEY
- AI responses may need JSON extraction from markdown-wrapped content
- File size limits (50MB JSON payload) may require chunking for large docs
- Chinese text encoding must be preserved throughout the pipeline