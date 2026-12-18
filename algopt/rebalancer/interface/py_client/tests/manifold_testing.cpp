// (c) Meta Platforms, Inc. and affiliates. Confidential and proprietary.

#include "algopt/rebalancer/interface/fb/Manifold.h"

#include "manifold/client/external_test_lib/ClientTestBase.h"
#include <pybind11/pybind11.h>

#include <string>

PYBIND11_MODULE(manifold_testing, m) {
  m.doc() = "Test hooks for overriding Rebalancer's ManifoldClient.";

  m.def(
      "use_fake_manifold",
      [] {
        auto bundle = facebook::manifold::client::makeFakeManifoldClient(
            std::string{facebook::rebalancer::interface::bucketName});
        facebook::rebalancer::interface::Manifold::setClientForTesting(
            std::move(bundle.client));
      },
      "Route Rebalancer Manifold calls to a fresh in-memory FakeBlobStorage.");

  m.def(
      "reset_manifold_client",
      [] {
        facebook::rebalancer::interface::Manifold::setClientForTesting(nullptr);
      },
      "Clear the test ManifoldClient override.");
}
