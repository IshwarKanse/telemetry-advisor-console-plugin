package main

import (
	"flag"
	"os"
	"strconv"
	"strings"

	server "telemetry-advisor-console-plugin/pkg"
)

func main() {
	portArg := flag.Int("port", 0, "server port to listen on (default: 9443)")
	certArg := flag.String("cert", "", "cert file path to enable TLS (disabled by default)")
	keyArg := flag.String("key", "", "private key file path to enable TLS (disabled by default)")
	tlsMinVersionArg := flag.String("tls-min-version", "", "Minimum TLS version supported. Value must match version names from https://golang.org/pkg/crypto/tls/#pkg-constants (default: VersionTLS12).")
	tlsCipherSuitesArg := flag.String("tls-cipher-suites", "", "Comma-separated list of cipher suites for the server. Values are from tls package constants (https://golang.org/pkg/crypto/tls/#pkg-constants). If omitted, the default Go cipher suites will be used")
	staticPathArg := flag.String("static-path", "", "static files path to serve frontend (default: './web/dist')")
	flag.Parse()

	port := mergeEnvValueInt("PORT", *portArg, 9443)
	cert := mergeEnvValue("CERT_FILE_PATH", *certArg, "")
	key := mergeEnvValue("PRIVATE_KEY_FILE_PATH", *keyArg, "")
	tlsMinVersion := mergeEnvValue("TLS_MIN_VERSION", *tlsMinVersionArg, "")
	tlsCipherSuites := mergeEnvValueSlice("TLS_CIPHER_SUITES", *tlsCipherSuitesArg)
	staticPath := mergeEnvValue("TELEMETRY_ADVISOR_CONSOLE_PLUGIN_STATIC_PATH", *staticPathArg, "./web/dist")

	server.Start(&server.Config{
		Port:            port,
		CertFile:        cert,
		PrivateKeyFile:  key,
		TLSMinVersion:   tlsMinVersion,
		TLSCipherSuites: tlsCipherSuites,
		StaticPath:      staticPath,
	})
}

func mergeEnvValue(key string, arg string, defaultValue string) string {
	if arg != "" {
		return arg
	}

	envValue := os.Getenv(key)

	if envValue != "" {
		return envValue
	}

	return defaultValue
}

func mergeEnvValueSlice(key string, arg string) []string {
	value := mergeEnvValue(key, arg, "")
	if value != "" {
		return strings.Split(value, ",")
	}
	return nil
}

func mergeEnvValueInt(key string, arg int, defaultValue int) int {
	if arg != 0 {
		return arg
	}

	envValue := os.Getenv(key)

	num, err := strconv.Atoi(envValue)
	if err == nil && num != 0 {
		return num
	}

	return defaultValue
}
