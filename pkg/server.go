package server

import (
	"context"
	"crypto/tls"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/gorilla/handlers"
	"github.com/gorilla/mux"
	"github.com/sirupsen/logrus"
	"k8s.io/apiserver/pkg/server/dynamiccertificates"
	k8sapiflag "k8s.io/component-base/cli/flag"
)

var log = logrus.WithField("module", "server")

// Config holds the settings of the static file server.
type Config struct {
	Port            int
	CertFile        string
	PrivateKeyFile  string
	TLSMinVersion   string
	TLSCipherSuites []string
	StaticPath      string
}

const serverTimeout = 30 * time.Second

// Start serves the built plugin files. The plugin reads its data from the
// Kubernetes API through the console, so the server has no API of its own.
func Start(cfg *Config) {
	router := setupRoutes(cfg)
	router.Use(corsHeaderMiddleware())

	loggedRouter := handlers.LoggingHandler(log.Logger.Out, router)

	tlsConfig := &tls.Config{
		MinVersion: tls.VersionTLS12,
	}

	if cfg.TLSMinVersion != "" {
		tlsVersion, err := k8sapiflag.TLSVersion(cfg.TLSMinVersion)
		if err != nil {
			logrus.WithError(err).Fatal("invalid TLS min version")
		}
		tlsConfig.MinVersion = tlsVersion
	}

	if len(cfg.TLSCipherSuites) > 0 {
		cipherSuiteIDs, err := k8sapiflag.TLSCipherSuites(cfg.TLSCipherSuites)
		if err != nil {
			logrus.WithError(err).Fatal("invalid TLS cipher suites")
		}
		tlsConfig.CipherSuites = cipherSuiteIDs
	}

	tlsEnabled := cfg.CertFile != "" && cfg.PrivateKeyFile != ""
	if tlsEnabled {
		// Build and run the controller which reloads the certificate and key
		// files whenever they change.
		certKeyPair, err := dynamiccertificates.NewDynamicServingContentFromFiles("serving-cert", cfg.CertFile, cfg.PrivateKeyFile)
		if err != nil {
			logrus.WithError(err).Fatal("unable to create TLS controller")
		}
		ctrl := dynamiccertificates.NewDynamicServingCertificateController(
			tlsConfig,
			nil,
			certKeyPair,
			nil,
			nil,
		)

		// Check that the cert and key files are valid.
		if err := ctrl.RunOnce(); err != nil {
			logrus.WithError(err).Fatal("invalid certificate/key files")
		}

		// Wire GetConfigForClient so every TLS handshake uses the dynamically
		// reloaded cert instead of the static cert loaded by ListenAndServeTLS.
		tlsConfig.GetConfigForClient = ctrl.GetConfigForClient
		// Notify the controller whenever the cert/key files change on disk.
		certKeyPair.AddListener(ctrl)

		ctx := context.Background()
		go ctrl.Run(1, ctx.Done())
		// Start the file watcher that detects cert rotation and notifies the controller.
		go certKeyPair.Run(ctx, 1)
	}

	httpServer := &http.Server{
		Handler:      loggedRouter,
		Addr:         fmt.Sprintf(":%d", cfg.Port),
		TLSConfig:    tlsConfig,
		ReadTimeout:  serverTimeout,
		WriteTimeout: serverTimeout,
	}

	if tlsEnabled {
		log.Infof("listening on https://:%d", cfg.Port)
		panic(httpServer.ListenAndServeTLS(cfg.CertFile, cfg.PrivateKeyFile))
	} else {
		log.Infof("listening on http://:%d", cfg.Port)
		panic(httpServer.ListenAndServe())
	}
}

func setupRoutes(cfg *Config) *mux.Router {
	r := mux.NewRouter()

	r.PathPrefix("/health").HandlerFunc(healthHandler())

	// serve front end files
	r.PathPrefix("/").Handler(filesHandler(http.Dir(cfg.StaticPath)))

	return r
}

func filesHandler(root http.FileSystem) http.Handler {
	fileServer := http.FileServer(root)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		filePath := r.URL.Path

		// disable caching for the plugin entry point and manifest
		if strings.HasPrefix(filePath, "/plugin-entry.js") || strings.HasPrefix(filePath, "/plugin-manifest.json") {
			w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
			w.Header().Set("Expires", "0")
		}

		fileServer.ServeHTTP(w, r)
	})
}

func healthHandler() http.HandlerFunc {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("ok"))
	})
}

func corsHeaderMiddleware() func(next http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			headers := w.Header()
			headers.Set("Access-Control-Allow-Origin", "*")
			next.ServeHTTP(w, r)
		})
	}
}
