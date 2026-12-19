package ai.dos.law;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Zero-dependency RFC 8259 JSON parser and serializer for the DOS Legal Core SDK.
 *
 * <p>JSON values map cleanly to standard Java / Kotlin types:
 * <ul>
 *   <li>JSON object &rarr; {@code Map<String, Object>} ({@link LinkedHashMap}, insertion-ordered)</li>
 *   <li>JSON array &rarr; {@code List<Object>} ({@link ArrayList})</li>
 *   <li>JSON string &rarr; {@link String} (with full Unicode escape &amp; surrogate pair support)</li>
 *   <li>JSON integer &rarr; {@link Long} (or {@link BigInteger} if outside 64-bit signed range)</li>
 *   <li>JSON float/exponent &rarr; {@link Double}</li>
 *   <li>JSON boolean &rarr; {@link Boolean}</li>
 *   <li>JSON null &rarr; {@code null}</li>
 * </ul>
 */
public final class Json {

    private static final int MAX_DEPTH = 128;

    private Json() {
    }

    /**
     * Parses any RFC 8259 JSON value from {@code input}.
     *
     * @throws IllegalArgumentException if {@code input} is null or not valid RFC 8259 JSON
     */
    public static Object parse(String input) {
        if (input == null) {
            throw new IllegalArgumentException("JSON input must not be null");
        }
        Parser parser = new Parser(input);
        Object value = parser.parseValue(0);
        parser.skipWhitespace();
        if (parser.pos != parser.len) {
            throw new IllegalArgumentException("Unexpected trailing JSON character at offset " + parser.pos);
        }
        return value;
    }

    /**
     * Parses a JSON object ({@code Map<String, Object>}).
     */
    @SuppressWarnings("unchecked")
    public static Map<String, Object> parseObject(String input) {
        Object val = parse(input);
        if (!(val instanceof Map<?, ?>)) {
            throw new IllegalArgumentException("Expected JSON object");
        }
        return (Map<String, Object>) val;
    }

    /**
     * Parses a JSON array ({@code List<Object>}).
     */
    @SuppressWarnings("unchecked")
    public static List<Object> parseArray(String input) {
        Object val = parse(input);
        if (!(val instanceof List<?>)) {
            throw new IllegalArgumentException("Expected JSON array");
        }
        return (List<Object>) val;
    }

    /**
     * Serializes a Java value into compact RFC 8259 JSON.
     */
    public static String stringify(Object value) {
        StringBuilder sb = new StringBuilder();
        writeValue(sb, value, 0);
        return sb.toString();
    }

    // -------------------------------------------------------------------------
    // Typed extraction helpers (Java & Kotlin friendly)
    // -------------------------------------------------------------------------

    @SuppressWarnings("unchecked")
    public static Map<String, Object> asObject(Object value) {
        if (value == null) {
            return null;
        }
        if (value instanceof Map<?, ?> map) {
            return (Map<String, Object>) map;
        }
        throw new IllegalArgumentException("Expected JSON object, got " + value.getClass().getSimpleName());
    }

    @SuppressWarnings("unchecked")
    public static List<Object> asArray(Object value) {
        if (value == null) {
            return null;
        }
        if (value instanceof List<?> list) {
            return (List<Object>) list;
        }
        throw new IllegalArgumentException("Expected JSON array, got " + value.getClass().getSimpleName());
    }

    public static String asString(Object value) {
        if (value == null) {
            return null;
        }
        if (value instanceof String s) {
            return s;
        }
        throw new IllegalArgumentException("Expected JSON string, got " + value.getClass().getSimpleName());
    }

    public static Boolean asBoolean(Object value) {
        if (value == null) {
            return null;
        }
        if (value instanceof Boolean b) {
            return b;
        }
        throw new IllegalArgumentException("Expected JSON boolean, got " + value.getClass().getSimpleName());
    }

    public static Long asLong(Object value) {
        if (value == null) {
            return null;
        }
        if (value instanceof Number n) {
            return n.longValue();
        }
        throw new IllegalArgumentException("Expected JSON number, got " + value.getClass().getSimpleName());
    }

    public static Integer asInt(Object value) {
        if (value == null) {
            return null;
        }
        if (value instanceof Number n) {
            return n.intValue();
        }
        throw new IllegalArgumentException("Expected JSON number, got " + value.getClass().getSimpleName());
    }

    public static Double asDouble(Object value) {
        if (value == null) {
            return null;
        }
        if (value instanceof Number n) {
            return n.doubleValue();
        }
        throw new IllegalArgumentException("Expected JSON number, got " + value.getClass().getSimpleName());
    }

    // -------------------------------------------------------------------------
    // Serializer
    // -------------------------------------------------------------------------

    private static void writeValue(StringBuilder sb, Object value, int depth) {
        if (depth > MAX_DEPTH) {
            throw new IllegalArgumentException("JSON nesting depth exceeded " + MAX_DEPTH);
        }
        if (value == null) {
            sb.append("null");
        } else if (value instanceof String s) {
            writeString(sb, s);
        } else if (value instanceof Boolean b) {
            sb.append(b ? "true" : "false");
        } else if (value instanceof Integer || value instanceof Long || value instanceof Short
            || value instanceof Byte || value instanceof BigInteger) {
            sb.append(value.toString());
        } else if (value instanceof Double d) {
            if (!Double.isFinite(d)) {
                throw new IllegalArgumentException("Cannot serialize non-finite double to JSON: " + d);
            }
            sb.append(d.toString());
        } else if (value instanceof Float f) {
            if (!Float.isFinite(f)) {
                throw new IllegalArgumentException("Cannot serialize non-finite float to JSON: " + f);
            }
            sb.append(f.toString());
        } else if (value instanceof BigDecimal bd) {
            sb.append(bd.toString());
        } else if (value instanceof Number n) {
            double d = n.doubleValue();
            if (!Double.isFinite(d)) {
                throw new IllegalArgumentException("Cannot serialize non-finite number to JSON: " + n);
            }
            sb.append(n.toString());
        } else if (value instanceof Map<?, ?> map) {
            sb.append('{');
            boolean first = true;
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                if (!(entry.getKey() instanceof String key)) {
                    throw new IllegalArgumentException("JSON object keys must be strings");
                }
                if (!first) {
                    sb.append(',');
                }
                first = false;
                writeString(sb, key);
                sb.append(':');
                writeValue(sb, entry.getValue(), depth + 1);
            }
            sb.append('}');
        } else if (value instanceof Iterable<?> iterable) {
            sb.append('[');
            boolean first = true;
            for (Object item : iterable) {
                if (!first) {
                    sb.append(',');
                }
                first = false;
                writeValue(sb, item, depth + 1);
            }
            sb.append(']');
        } else if (value instanceof Object[] array) {
            sb.append('[');
            for (int i = 0; i < array.length; i++) {
                if (i > 0) {
                    sb.append(',');
                }
                writeValue(sb, array[i], depth + 1);
            }
            sb.append(']');
        } else {
            throw new IllegalArgumentException("Unsupported JSON value type: " + value.getClass().getName());
        }
    }

    private static void writeString(StringBuilder sb, String s) {
        sb.append('"');
        int len = s.length();
        for (int i = 0; i < len; i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"' -> sb.append("\\\"");
                case '\\' -> sb.append("\\\\");
                case '\b' -> sb.append("\\b");
                case '\f' -> sb.append("\\f");
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                case '\t' -> sb.append("\\t");
                default -> {
                    if (c < 0x20) {
                        sb.append(String.format("\\u%04x", (int) c));
                    } else {
                        sb.append(c);
                    }
                }
            }
        }
        sb.append('"');
    }

    // -------------------------------------------------------------------------
    // RFC 8259 Recursive-Descent Parser
    // -------------------------------------------------------------------------

    private static final class Parser {
        final String src;
        final int len;
        int pos;

        Parser(String src) {
            this.src = src;
            this.len = src.length();
            this.pos = 0;
        }

        void skipWhitespace() {
            while (pos < len) {
                char c = src.charAt(pos);
                if (c == ' ' || c == '\t' || c == '\r' || c == '\n') {
                    pos++;
                } else {
                    break;
                }
            }
        }

        Object parseValue(int depth) {
            if (depth > MAX_DEPTH) {
                throw new IllegalArgumentException("JSON nesting depth exceeded " + MAX_DEPTH);
            }
            skipWhitespace();
            if (pos >= len) {
                throw new IllegalArgumentException("Unexpected end of JSON input at offset " + pos);
            }
            char c = src.charAt(pos);
            return switch (c) {
                case '{' -> parseObject(depth + 1);
                case '[' -> parseArray(depth + 1);
                case '"' -> parseString();
                case 't' -> parseLiteral("true", Boolean.TRUE);
                case 'f' -> parseLiteral("false", Boolean.FALSE);
                case 'n' -> parseLiteral("null", null);
                default -> {
                    if (c == '-' || (c >= '0' && c <= '9')) {
                        yield parseNumber();
                    }
                    throw new IllegalArgumentException("Unexpected JSON token '" + c + "' at offset " + pos);
                }
            };
        }

        private Map<String, Object> parseObject(int depth) {
            pos++; // consume '{'
            Map<String, Object> map = new LinkedHashMap<>();
            skipWhitespace();
            if (pos < len && src.charAt(pos) == '}') {
                pos++;
                return map;
            }
            while (true) {
                skipWhitespace();
                if (pos >= len || src.charAt(pos) != '"') {
                    throw new IllegalArgumentException("Expected string key in JSON object at offset " + pos);
                }
                String key = parseString();
                skipWhitespace();
                if (pos >= len || src.charAt(pos) != ':') {
                    throw new IllegalArgumentException("Expected ':' after JSON object key at offset " + pos);
                }
                pos++; // consume ':'
                Object value = parseValue(depth);
                map.put(key, value);
                skipWhitespace();
                if (pos >= len) {
                    throw new IllegalArgumentException("Unterminated JSON object at offset " + pos);
                }
                char sep = src.charAt(pos);
                if (sep == '}') {
                    pos++;
                    return map;
                }
                if (sep != ',') {
                    throw new IllegalArgumentException("Expected ',' or '}' in JSON object at offset " + pos);
                }
                pos++; // consume ','
            }
        }

        private List<Object> parseArray(int depth) {
            pos++; // consume '['
            List<Object> list = new ArrayList<>();
            skipWhitespace();
            if (pos < len && src.charAt(pos) == ']') {
                pos++;
                return list;
            }
            while (true) {
                list.add(parseValue(depth));
                skipWhitespace();
                if (pos >= len) {
                    throw new IllegalArgumentException("Unterminated JSON array at offset " + pos);
                }
                char sep = src.charAt(pos);
                if (sep == ']') {
                    pos++;
                    return list;
                }
                if (sep != ',') {
                    throw new IllegalArgumentException("Expected ',' or ']' in JSON array at offset " + pos);
                }
                pos++; // consume ','
            }
        }

        private String parseString() {
            pos++; // consume opening '"'
            StringBuilder sb = new StringBuilder();
            while (pos < len) {
                char c = src.charAt(pos++);
                if (c == '"') {
                    return sb.toString();
                }
                if (c < 0x20) {
                    throw new IllegalArgumentException("Unescaped control character in JSON string at offset " + (pos - 1));
                }
                if (c == '\\') {
                    if (pos >= len) {
                        throw new IllegalArgumentException("Unterminated escape sequence in JSON string");
                    }
                    char esc = src.charAt(pos++);
                    switch (esc) {
                        case '"' -> sb.append('"');
                        case '\\' -> sb.append('\\');
                        case '/' -> sb.append('/');
                        case 'b' -> sb.append('\b');
                        case 'f' -> sb.append('\f');
                        case 'n' -> sb.append('\n');
                        case 'r' -> sb.append('\r');
                        case 't' -> sb.append('\t');
                        case 'u' -> {
                            char high = parseHex4();
                            if (Character.isHighSurrogate(high)) {
                                if (pos + 1 < len && src.charAt(pos) == '\\' && src.charAt(pos + 1) == 'u') {
                                    pos += 2;
                                    char low = parseHex4();
                                    if (!Character.isLowSurrogate(low)) {
                                        throw new IllegalArgumentException("Invalid low surrogate escape at offset " + pos);
                                    }
                                    sb.append(high).append(low);
                                } else {
                                    throw new IllegalArgumentException("Unpaired high surrogate escape at offset " + pos);
                                }
                            } else if (Character.isLowSurrogate(high)) {
                                throw new IllegalArgumentException("Unpaired low surrogate escape at offset " + pos);
                            } else {
                                sb.append(high);
                            }
                        }
                        default -> throw new IllegalArgumentException("Invalid escape '\\" + esc + "' at offset " + (pos - 1));
                    }
                } else {
                    sb.append(c);
                }
            }
            throw new IllegalArgumentException("Unterminated JSON string");
        }

        private char parseHex4() {
            if (pos + 4 > len) {
                throw new IllegalArgumentException("Incomplete \\uXXXX escape at offset " + pos);
            }
            int codeUnit = 0;
            for (int i = 0; i < 4; i++) {
                char h = src.charAt(pos++);
                int digit;
                if (h >= '0' && h <= '9') {
                    digit = h - '0';
                } else if (h >= 'a' && h <= 'f') {
                    digit = 10 + (h - 'a');
                } else if (h >= 'A' && h <= 'F') {
                    digit = 10 + (h - 'A');
                } else {
                    throw new IllegalArgumentException("Invalid hex digit '" + h + "' in \\u escape at offset " + (pos - 1));
                }
                codeUnit = (codeUnit << 4) | digit;
            }
            return (char) codeUnit;
        }

        private Object parseLiteral(String literal, Object value) {
            if (!src.startsWith(literal, pos)) {
                throw new IllegalArgumentException("Invalid JSON literal at offset " + pos);
            }
            pos += literal.length();
            return value;
        }

        private Number parseNumber() {
            int start = pos;
            if (src.charAt(pos) == '-') {
                pos++;
            }
            if (pos >= len) {
                throw new IllegalArgumentException("Invalid JSON number at offset " + start);
            }
            char first = src.charAt(pos);
            if (first == '0') {
                pos++;
                if (pos < len && isAsciiDigit(src.charAt(pos))) {
                    throw new IllegalArgumentException("Leading zeros are not allowed in JSON numbers at offset " + start);
                }
            } else if (first >= '1' && first <= '9') {
                pos++;
                while (pos < len && isAsciiDigit(src.charAt(pos))) {
                    pos++;
                }
            } else {
                throw new IllegalArgumentException("Invalid JSON number at offset " + start);
            }

            boolean isFloat = false;
            if (pos < len && src.charAt(pos) == '.') {
                isFloat = true;
                pos++;
                if (pos >= len || !isAsciiDigit(src.charAt(pos))) {
                    throw new IllegalArgumentException("Expected digit after decimal point at offset " + pos);
                }
                while (pos < len && isAsciiDigit(src.charAt(pos))) {
                    pos++;
                }
            }

            if (pos < len && (src.charAt(pos) == 'e' || src.charAt(pos) == 'E')) {
                isFloat = true;
                pos++;
                if (pos < len && (src.charAt(pos) == '+' || src.charAt(pos) == '-')) {
                    pos++;
                }
                if (pos >= len || !isAsciiDigit(src.charAt(pos))) {
                    throw new IllegalArgumentException("Expected digit in exponent at offset " + pos);
                }
                while (pos < len && isAsciiDigit(src.charAt(pos))) {
                    pos++;
                }
            }

            String raw = src.substring(start, pos);
            if (isFloat) {
                double d = Double.parseDouble(raw);
                if (!Double.isFinite(d)) {
                    throw new IllegalArgumentException("Non-finite JSON number: " + raw);
                }
                return d;
            }
            try {
                return Long.parseLong(raw);
            } catch (NumberFormatException overflow) {
                return new BigInteger(raw);
            }
        }

        private static boolean isAsciiDigit(char c) {
            return c >= '0' && c <= '9';
        }
    }
}
