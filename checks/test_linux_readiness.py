"""Caddy can listen before its first host certificate is ready."""
from http.client import HTTPConnection
import ssl
import unittest
from unittest.mock import Mock, patch

from deploy import smoke


class ProxyReadiness(unittest.TestCase):
    def setUp(self):
        for target, value in (('PROXY', 'caddy'), ('time', Mock()), ('connection', Mock())):
            change = patch.object(smoke, target, value)
            change.start()
            self.addCleanup(change.stop)
        smoke.time.monotonic.return_value = 0
        self.client = Mock(spec=HTTPConnection)
        self.client.getresponse.return_value.status = 200
        smoke.connection.return_value=self.client

    def test_waits_for_verified_https_before_pairing(self):
        transient = ssl.SSLError('First issuance in progress')
        transient.reason = 'TLSV1_ALERT_INTERNAL_ERROR'
        smoke.connection.side_effect = [transient, self.client]
        smoke.time.monotonic.side_effect = [0, 0.2]
        smoke.wait_for_https()
        self.assertEqual(smoke.connection.call_count, 2)
        self.client.request.assert_called_once_with('GET', '/health', headers={'Host': smoke.DOMAIN})
        self.client.close.assert_called_once()

    def test_certificate_failure_is_not_retried(self):
        smoke.connection.side_effect = ssl.SSLCertVerificationError('Wrong host')
        with self.assertRaises(ssl.SSLCertVerificationError):
            smoke.wait_for_https()
        smoke.connection.assert_called_once()

    def test_bounded_wait(self):
        smoke.time.monotonic.side_effect = [0, 60]
        self.client.getresponse.return_value.status = 503
        with self.assertRaisesRegex(SystemExit, '503'):
            smoke.wait_for_https()
        self.client.close.assert_called_once()

    def test_unavailable_then_ready(self):
        smoke.connection.side_effect = [ConnectionRefusedError(), self.client, self.client]
        self.client.getresponse.side_effect = [Mock(status=502), Mock(status=200)]
        smoke.wait_for_https()
        self.assertEqual(self.client.close.call_count, 2)
        self.assertEqual(smoke.time.sleep.call_count, 2)

    def test_external_proxy_is_not_probed(self):
        smoke.PROXY = 'external'
        smoke.wait_for_https()
        smoke.connection.assert_not_called()
