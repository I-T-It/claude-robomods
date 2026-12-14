package main

import (
	"fmt"

	"github.com/google/uuid"
	"github.com/pkg/errors"
	"github.com/spf13/pflag"
	"rsc.io/quote"
)

func main() {
	pflag.Parse()
	fmt.Println(uuid.NewString(), errors.New("x"), quote.Hello())
}
